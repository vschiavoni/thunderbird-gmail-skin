from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
from contextlib import ExitStack
from tempfile import TemporaryDirectory
import argparse
import json
import base64

root = Path(__file__).resolve().parent
source = root / 'thunder-g'
parser = argparse.ArgumentParser(description='Build the GitHub and marketplace extension packages.')
parser.add_argument('--target', choices=('all', 'github', 'marketplace'), default='all')
target = parser.parse_args().target
manifest = json.loads((source / 'manifest.json').read_text())
version = manifest['version']
outputs = {'github': f'thunder-g-{version}.xpi', 'marketplace': f'thunder-g-{version}-marketplace.xpi'}
if target != 'all':
    outputs = {target: outputs[target]}

with TemporaryDirectory(dir=root) as temporary:
    with ExitStack() as stack:
        archives = {channel: stack.enter_context(ZipFile(Path(temporary) / name, 'w', ZIP_DEFLATED))
                    for channel, name in outputs.items()}
        for path in sorted(source.rglob('*')):
            if not path.is_file():
                continue
            relative = path.relative_to(source).as_posix()
            data = path.read_bytes()
            if relative == 'experiments/api.js':
                # Package renderer into the experiment script. loadSubScript rejects
                # unsigned extension jar URIs as untrusted in Thunderbird 153.
                skin = '\n'.join((root / 'chrome' / name).read_text() for name in
                                 ['gmail-inspired.css', 'gmail-columns.css'])
                data += ('\nvar GMAIL_TYPOGRAPHY_CSS = ' + json.dumps((source / 'typography.css').read_text()) + ';\n').encode()
                data += ('\nvar GMAIL_SKIN_CSS = ' + json.dumps(skin) + ';\n').encode()
                data += ('\nvar GMAIL_CONVERSATIONS_CSS = ' + json.dumps((root / 'chrome/gmail-conversations.css').read_text()) + ';\n').encode()
                catalogs = {language: json.loads((source / '_locales' / language / 'messages.json').read_text()) for language in ['en', 'it']}
                data += ('\nvar THUNDER_G_CATALOGS = ' + json.dumps(catalogs) + ';\n').encode()
                data += b'\n' + (source / 'localization.js').read_bytes()
                data += b'\n' + (source / 'addresses.js').read_bytes()
                data += b'\n' + (source / 'message-order.js').read_bytes()
                data += b'\n' + (source / 'gmail-import.js').read_bytes()
                data += b'\n' + (source / 'email-markup.js').read_bytes()
                data += b'\n' + (source / 'label-navigation.js').read_bytes()
                data += b'\n' + (source / 'labels.js').read_bytes()
                data += b'\n' + (source / 'unified-labels.js').read_bytes()
                data += b'\n' + (source / 'unified-label-writes.js').read_bytes()
                data += b'\n' + (source / 'gmail-label-copy.js').read_bytes()
                data += b'\n' + (source / 'label-menu.js').read_bytes()
                data += b'\n' + (source / 'gmail-label-colors.js').read_bytes()
                data += b'\n' + (source / 'gmail-label-folders.js').read_bytes()
                data += b'\n' + (source / 'label-backup.js').read_bytes()
                data += b'\n' + (source / 'label-backup-native.js').read_bytes()
                data += b'\n' + (source / 'nested-labels.js').read_bytes()
                data += b'\n' + (source / 'shortcuts.js').read_bytes()
                data += b'\n' + (source / 'default-reply.js').read_bytes()
                data += b'\n' + (source / 'dock-icon.js').read_bytes()
                data += b'\n' + (source / 'snooze.js').read_bytes()
                data += b'\n' + (source / 'snooze-native.js').read_bytes()
                data += b'\n' + (source / 'snooze-ui.js').read_bytes()
                data += b'\n' + (source / 'snooze-order.js').read_bytes()
                data += b'\n' + (source / 'context-menu.js').read_bytes()
                data += b'\n' + (source / 'reading.js').read_bytes()
                data += b'\n' + (source / 'navigation-history.js').read_bytes()
                data += b'\n' + (source / 'dates.js').read_bytes()
                data += b'\n' + (source / 'startup.js').read_bytes()
                data += b'\n' + (source / 'stars.js').read_bytes()
                brand = base64.b64encode((source / 'icons/thunder-g-128.png').read_bytes()).decode()
                data += ('\nvar GM_SIDEBAR_BRAND = "data:image/png;base64,' + brand + '";\n').encode()
                data += b'\n' + (source / 'search-query.js').read_bytes()
                data += b'\n' + (source / 'search-index.js').read_bytes()
                data += b'\n' + (source / 'search-native.js').read_bytes()
                data += b'\n' + (source / 'inbox.js').read_bytes()
                data += b'\n' + (source / 'conversation.js').read_bytes()
                data += b'\n' + (source / 'compose.js').read_bytes()
                data += b'\n' + (source / 'pagination.js').read_bytes()
                data += b'\n' + (source / 'attachment-previews.js').read_bytes()
                data += b'\n' + (source / 'independent-reader.js').read_bytes()
            for channel, archive in archives.items():
                payload = data
                if channel == 'marketplace' and relative == 'manifest.json':
                    del manifest['browser_specific_settings']['gecko']['update_url']
                    payload = (json.dumps(manifest, indent=2) + '\n').encode()
                info = ZipInfo(relative, date_time=(1980, 1, 1, 0, 0, 0))
                info.compress_type = ZIP_DEFLATED
                info.external_attr = 0o100644 << 16
                archive.writestr(info, payload)
    for name in outputs.values():
        output = root / name
        (Path(temporary) / name).replace(output)
        print(output)
