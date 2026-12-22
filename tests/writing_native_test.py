"""Run with THUNDER_G_TEST_BINARY=/path/to/thunderbird and a graphical session."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
BINARY = os.environ.get("THUNDER_G_TEST_BINARY")


@unittest.skipUnless(BINARY, "set THUNDER_G_TEST_BINARY for offline editor integration")
class WritingEditorTest(unittest.TestCase):
    def test_native_editor(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            profile = root / "profile"
            local = profile / "Mail" / "Local Folders"
            local.mkdir(parents=True)
            prefs = {
                "extensions.autoDisableScopes": 0,
                "extensions.enabledScopes": 15,
                "extensions.update.enabled": False,
                "mail.shell.checkDefaultClient": False,
                "mailnews.start_page.enabled": False,
                "mailnews.database.global.indexer.enabled": False,
                "mail.accountmanager.accounts": "account1",
                "mail.accountmanager.defaultaccount": "account1",
                "mail.accountmanager.localfoldersserver": "server1",
                "mail.account.account1.server": "server1",
                "mail.server.server1.hostname": "Local Folders",
                "mail.server.server1.type": "none",
                "mail.server.server1.userName": "nobody",
                "mail.server.server1.directory-rel": "[ProfD]Mail/Local Folders",
                "datareporting.policy.dataSubmissionEnabled": False,
            }
            (profile / "user.js").write_text("".join(
                f'user_pref("{key}", {json.dumps(value)});\n' for key, value in prefs.items()
            ))
            # Build a disposable copy so no release package can contain test hooks.
            for folder in ("chrome", "thunder-g"):
                shutil.copytree(ROOT / folder, root / folder)
            shutil.copyfile(ROOT / "build.py", root / "build.py")
            api = root / "thunder-g/experiments/api.js"
            source = api.read_text()
            entry = "getAPI(context) {"
            self.assertEqual(source.count(entry), 1)
            hook = Path(__file__).with_name("writing-native.js").read_text()
            api.write_text(source.replace(entry, entry + " runWritingTest(" +
                                          json.dumps(str(profile)) + ");") + "\n" + hook)
            subprocess.run([sys.executable, "build.py", "--target", "marketplace"],
                           cwd=root, check=True)
            package, = root.glob("*.xpi")
            with zipfile.ZipFile(package) as archive:
                addon = json.loads(archive.read("manifest.json"))["browser_specific_settings"]["gecko"]["id"]
            (profile / "extensions").mkdir()
            package.rename(profile / "extensions" / (addon + ".xpi"))
            env = dict(os.environ, HOME=str(root), MOZ_NO_REMOTE="1", MOZ_CRASHREPORTER_DISABLE="1")
            process = subprocess.run([BINARY, "-no-remote", "-profile", str(profile), "-offline"],
                                     cwd=root, env=env, timeout=60, capture_output=True)
            report = profile / "writing.json"
            self.assertTrue(report.exists(), process.stderr[-3000:])
            result = json.loads(report.read_text())
            self.assertNotIn("error", result, result)
            self.assertEqual(process.returncode, 0)
            self.assertTrue(result.get("complete"), result)
