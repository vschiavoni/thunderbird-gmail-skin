---
description: "Install the Thunderbird linter, check a marketplace package before release and understand how Thunder-G packages updates for GitHub and the Thunderbird marketplace."
---

# Developer Guide

To install Thunder-G directly, download the versioned `.xpi` from the latest GitHub release. In Thunderbird, open **Add-ons and Themes**, open the gear menu, choose **Install Add-on From File**, and select the downloaded file. [Download Thunder-G from GitHub](https://github.com/vschiavoni/thunderbird-gmail-skin/releases/latest).

## Install the Thunderbird linter

Release maintainers need Git, Python 3, Node.js 24.15 or later, and npm. Run these commands from the root of your Thunder-G clone. They install the linter revision used by the project inside Git’s local directory and install its locked dependencies.

```sh
linter="$(git rev-parse --path-format=absolute --git-common-dir)/webext-linter"
git clone https://github.com/thunderbird/webext-linter.git "$linter"
git -C "$linter" checkout --detach ccceed2c23beaa7a8681e9e65c236a41d89bd285
(cd "$linter" && npm ci --ignore-scripts --no-audit --no-fund)
```

## Check the marketplace package before release

Run `python3 publish.py <next-version>` with the version you are preparing. After the tests and build, the script runs the Thunderbird linter against the new marketplace XPI with experiment APIs enabled. If the check fails, it restores the version and changelog and removes the new release artifacts. Fix the reported issues and rerun the same command.

Use `--dry-run` to preview the release plan. The full check runs during local release preparation and may need network access to refresh the linter's review data.

## GitHub and marketplace builds

Run `python3 build.py` from the repository root to build both packages from the same sources. To build a single package, use `--target github` or `--target marketplace`.

| Distribution | Output file | How updates work |
| --- | --- | --- |
| GitHub Releases | `thunder-g-<version>.xpi` | The manifest points Thunderbird to the GitHub update feed through `update_url`. |
| Thunderbird marketplace (ATN) | `thunder-g-<version>-marketplace.xpi` | The manifest omits `update_url` so ATN manages updates for installations from the marketplace. |

The GitHub release workflow publishes the GitHub package and its update feed. Marketplace submission is a separate, manual step. See [Publishing a release](./releasing.md).

## Manual test history

The [declared Thunderbird range](../README.md#compatibility) determines which versions can install the extension. The table records checks performed in a running mail client. Manual checks on Thunderbird 161.x and 162.x are still undocumented here.

| Client | Platform | Thunder-G package | Workflows checked |
| --- | --- | --- | --- |
| Thunderbird 160.0 | macOS (Apple silicon) | Patched XPI from the 160 compatibility check | In an offline profile with fictional mail: Inbox label display and selection, label changes, snooze and unsnooze, conversation reading, in-window compose and reply, and draft autosave. |
| Thunderbird 159.0 | macOS (Apple silicon) | Same patched XPI | Inbox labels, conversation reading, in-window replies and draft autosave. |
| Thunderbird 159.x | Windows, Linux | Version unrecorded | Both platforms were tested. Workflow details were not recorded. |
| Thunderbird 158.x | macOS (Apple silicon), Windows, Linux | Version unrecorded | All three platforms were tested. Workflow details were not recorded. |
| Thunderbird 153 | macOS | Version unrecorded | Tested. Workflow details were not recorded. |
| Betterbird 153.5.0esr-bb11 | macOS (Apple silicon) | Version unrecorded | Tested. Workflow details were not recorded. |

The 160.0 and 159.0 checks were documented in a checkout whose manifest version was 0.29.0. The record identifies the same patched XPI in both runs and gives no package checksum. The checks on Thunderbird 153 and 158.x predate that patch. [Original test notes](https://github.com/vschiavoni/thunderbird-gmail-skin/commit/92bc2cb9)
