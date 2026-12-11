<div align="center">
  <img src="documentation/content/docs/resources/logo.png" height="100" alt="Thunder-G logo">
  <h3>Thunder-G</h3>
  <p><i>A Gmail-inspired interface for Thunderbird.</i></p>
  <p>
    <a href="https://github.com/vschiavoni/thunderbird-gmail-skin/releases/latest"><img src="https://img.shields.io/github/v/release/vschiavoni/thunderbird-gmail-skin?style=for-the-badge&amp;color=3b82f6&amp;labelColor=172554&amp;logo=github&amp;logoColor=white" alt="Latest release"></a>
    <a href="https://github.com/vschiavoni/thunderbird-gmail-skin/releases"><img src="https://img.shields.io/github/downloads/vschiavoni/thunderbird-gmail-skin/total?style=for-the-badge&amp;color=f59e0b&amp;labelColor=451a03&amp;logo=github&amp;logoColor=white" alt="Total release downloads"></a>
    <a href="https://vschiavoni.github.io/thunderbird-gmail-skin/"><img src="https://img.shields.io/badge/Docs-%E2%86%97-34a853?style=for-the-badge&amp;labelColor=173b25" alt="Documentation"></a>
  </p>
</div>

Thunder-G brings a Gmail-style inbox to the email accounts you already use in Thunderbird.
Organize mail with colored labels, click a label to see related messages, or snooze a conversation until you need it.
Turn on the optional conversation reader to follow a thread and reply in the same window.

<div align="center">

<img src="documentation/static/img/thunder-g-inbox-reveal.gif" width="1200" alt="A Thunderbird inbox with sample mail transitions into the Thunder-G demo. Press L to open the label picker and add a label beside the message subject.">

<p><a href="https://vschiavoni.github.io/thunderbird-gmail-skin/#demo"><img src="https://img.shields.io/badge/Try_the_interactive_demo_%E2%86%92-1d4ed8?style=for-the-badge" alt="Try the interactive demo"></a></p>
</div>

## Install

1. Download the `.xpi` from the [latest release](https://github.com/vschiavoni/thunderbird-gmail-skin/releases/latest).
2. In Thunderbird, open **Add-ons Manager → gear → Install Add-on From File**, select it and restart.
3. Use the built-in **System theme**, **Classic layout** and **Table View**.
4. Open **Add-ons Manager → Thunder-G → Preferences** to configure optional features.

Install the [Google Sans variable font](https://fonts.google.com/specimen/Google+Sans) locally to get the Google Sans Text design in the interface (optical size 17) and the Google Sans design in the Thunder-G wordmark (optical size 18).
The separate Google Sans Text and Google Sans static fonts also work.
Install [Google Sans Code](https://fonts.google.com/specimen/Google+Sans+Code) for monospaced text, then turn on **Appearance → Use Google fonts** in Thunder-G.

No Python, Node.js or profile CSS is needed.
Coming from the old Python installer or `inline-labels` extension? Read the [migration guide](documentation/content/docs/updates.md#migrating-an-older-installer-managed-profile) first.

## Quick tips

- Press **L** to apply labels; click a label chip to find matching mail.
- All accounts and mail folders use the same message-list columns: selection, star, sender, labels/subject, attachment, and date.
  Saved native layouts return when the add-on is disabled.
- Enable **Show column headers** in Preferences → Inbox to sort or resize columns.
- Conversation reading and in-window writing are experimental and off by default.
  See [settings](documentation/content/docs/settings.md) for setup and add-on compatibility.
- Snooze conversations until a chosen time, with early return on a new reply.
  Thunderbird processes reminders while running and catches up when reopened.
  Gmail label import and BIMI logos need separate setup.
  See the guides below.

## Guides

| For users | For developers |
| --- | --- |
| [Settings and optional features](documentation/content/docs/settings.md) | [Setup, architecture and testing](documentation/content/docs/development.md) |
| [Keyboard shortcuts](documentation/content/docs/keyboard-shortcuts.md) | [Contributing](documentation/content/guides/contributing.md) |
| [Labels](documentation/content/docs/labels.md) | [Release publishing](documentation/content/guides/releasing.md) |
| [Troubleshooting and reporting issues](documentation/content/docs/troubleshooting.md) | [DKIM/BIMI integration](documentation/content/integrations/README.md) |
| [Updates, removal and migration](documentation/content/docs/updates.md) | [Changelog](CHANGELOG.md) |

Thunder-G has privileged access to Thunderbird’s UI and profile.
The bundled code has no telemetry; optional [BIMI logos](documentation/content/docs/settings.md#sender-logos) download remote images.
Label synchronization depends on your provider and other clients; Exchange cross-client tag synchronization is unsupported.

## Compatibility

We support **Thunderbird 153.0–162.x**.
The newest version we’ve tested manually is **Thunderbird 160.0 on macOS (Apple silicon)**.
See our [manual test history](documentation/content/guides/developer-guide.md#manual-test-history) for the workflows we checked and results on Windows, Linux and Betterbird.

> [!NOTE]
> This independent project is not affiliated with Google and requires no Gmail account.
> It works with your existing email provider.
> Cross-client synchronization of Exchange tags is not supported.

 ## Thunderbird pre-release check

See the [Developer Guide](documentation/content/guides/developer-guide.md) to install the Thunderbird linter used during local release preparation.
