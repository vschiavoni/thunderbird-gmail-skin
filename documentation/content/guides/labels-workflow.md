---
description: "Apply and organize Thunder-G labels, create nested paths, adjust sidebar and message-chip visibility, and review conversation-wide changes."
---

# Organize mail with labels

Thunder-G uses the client's native tags. Label definitions are shared by the
profile's accounts; synchronization to another device depends on the provider
and the other client. It does not turn Thunderbird tags into Gmail server labels,
and cross-client Exchange tag synchronization is unsupported.

## Apply an existing label

1. Select a message in the list, or open a conversation.
2. Press **L**, then search by the label's full name or nested path.
3. Use Up/Down to navigate and Space to toggle a checkbox, or click it.
4. Close the picker with Escape and check the chips beside the subject.

The picker does not require **Gmail keyboard shortcuts**. In the list, label changes
apply to the conversations containing the selected messages. In Thunder-G's reader,
they apply to the whole resolved conversation, including locally available sent replies.
Native numeric tag actions and chip removal also use conversation-wide updates.
The active message in the reader determines the toggle's starting state; it does
not restrict the update to that one message.

A mixed checkbox means only some resolved messages carry the tag. Wait for
conversation loading before changing it, and check any reported cross-folder failures.
Messages are related through native threads and exact Message-ID/References links
in available local account summaries, not by matching subject text.

New arrivals inherit the union of existing conversation labels without removing
other assignments or changing read/unread state. Installation itself does not
relabel the mailbox in bulk.

## See Gmail labels beside your own

Turn on **Labels > Use Gmail labels** in the settings to see the labels
your Gmail accounts already have, in the message list, in conversations and in
the **Labels** section of the sidebar. It works with Gmail accounts connected
through IMAP.

- A label with the same full path in Gmail and in Thunder-G appears once, with
  your color. Capital letters do not matter, and copies made by the Gmail import
  under `GMAIL-Labels` count as the same label.
- Selecting a label lists the messages that have it in Gmail or in Thunder-G, from
  every account, once each. Spam and Trash are left out.
- Labels that come from Gmail have the same options menu as your own: color,
  visibility, edit, remove and add sublabel.

### Labels as folders

Gmail also sends labels to mail programs as folders, but only those with **Show in
IMAP**, so one account may have a long list and another none. Thunder-G hides these
folders in the account list, because the same labels are under **Labels**. To see them,
choose **Labels > Also as folders** in the settings.

They also stay visible when the Labels list is not shown, when you add one to the
favorites, or while one is open. A label that Thunderbird uses as archive or templates
folder is never hidden. Hiding changes nothing in Gmail and moves no email.

### Change Gmail labels

Use the same menus, shortcuts and remove buttons as for your own labels. Thunder-G
chooses where to write for each message:

- **Gmail message:** the label is added or removed in Gmail, so you also see the
  change on the web and on your phone. A label Gmail does not have yet is created,
  parents included.
- **Message of any other account:** the label is a Thunderbird tag on this computer.

**Undo** reverses the change in Gmail too. A label created for it stays, empty.
Removing a label never deletes the message: Thunder-G moves it from that label to
All Mail, as Archive does for the Inbox. This works for the last label as well.
**All Mail** must have **Show in IMAP** turned on.

If Gmail refuses a change, or you are offline, the label returns to its previous
state and a message explains why. Drafts, Spam and Trash keep using tags.

Tags you set on Gmail messages before are not in Gmail yet. The label menu shows
them with a partial check mark: select it and choose **Apply** to add the label in
Gmail. To do this for many messages, open the label in the sidebar, select all
messages and use the same menu. Messages from other accounts keep their tag.

Renaming, moving or removing a label from its options menu in the sidebar does the
same in every Gmail account that has it. Removing keeps the messages. A label that
has sublabels in Gmail cannot be removed until you move or remove them.

### Copy labels you set before

Labels set before you turned this option on, or while it was off, are Thunderbird tags
that Gmail does not have. **Labels missing in Gmail**, under **Labels > Sync
with Gmail** in the settings, lists them for each Gmail account, with the number of
messages. Tick those you want in Gmail and select **Copy labels to Gmail**; nothing is
ticked beforehand. Labels that Gmail lacks are created, and
nothing is removed. Messages whose label was taken off in Gmail are left out.

Only messages that Thunderbird has already listed are counted. There is no Undo for
the whole copy; you can remove a label from its options menu in the sidebar.

### Sync labels and colors

IMAP carries neither label colors nor the labels without **Show in IMAP** in Gmail.
With **Use Gmail labels** on, Thunder-G exchanges them
through Gmail's own service, with the Google sign-in that Thunderbird already uses
for the account:

- Every label of the account appears, and you can set, rename and remove it.
- Your color goes to the Gmail label with the same name. Gmail accepts a fixed
  palette, so it receives the closest color; Thunder-G keeps showing yours.
- Labels that exist only in Gmail take their Gmail color in Thunder-G.
- A color you chose in Gmail stays until you change that label's color in Thunder-G.

Thunder-G syncs when you turn the option on, when Thunderbird starts, when you
change a label or its color, and every 15 minutes. Opening a label also asks Gmail for
its messages, and the open list adds the ones that arrive. It exchanges label names, colors
and the numbers of the messages that have them, only with `gmail.googleapis.com`,
and never reads the text of a message. If Google refuses the request, the settings
page says so, and only the labels with **Show in IMAP** are available.

Thunder-G uses what Thunderbird has already downloaded, so a change made elsewhere
appears after Thunderbird updates that label's folder.

To sync without waiting, open **Labels > Sync with Gmail** in the settings.
**Sync labels** reads the labels and their messages again and updates the label folders;
**Sync colors** compares colors only. The table below has one line for each account: how
long ago its labels and colors were synced, what changed, or why it failed.

If a label is missing, look under **Labels > Sync with Gmail** for an error of
its account, or turn on **Show in IMAP** for it in Gmail, under **Settings > Labels**, then restart Thunderbird. If it is still missing, right-click the
account, select **Subscribe** and select the label. Labels deleted in Gmail are
not shown, even when older messages in Thunderbird still mention them.

## Create a nested label

For a project hierarchy such as `Work/Project A`:

1. Select the intended conversation and press **L**.
2. Choose **Create new**, enter `Project A`, enable **Nest label under**, and select `Work`.
3. Check the created label on the conversation.

Creating from the picker also assigns the label to the selected conversations.
To create a definition without assigning it, use a sidebar label's **⋮ → Add
sublabel** instead. Enable the native **Tags** folder-pane mode to see the Labels tree.

Parent and child assignments are independent. A message tagged `Work/Project A`
is not automatically tagged `Work`. Missing intermediate parent definitions do
not delete children; the tree uses the closest existing ancestor. The picker
always shows full paths, regardless of collapsed branches.

## Keep the sidebar and list readable

Hover a sidebar label, or focus it with the keyboard, and open **⋮**.

| Control | Effect | What stays intact |
| --- | --- | --- |
| **In label list → Show** | Always shows the sidebar entry | Assignments and list chips |
| **Show if unread** | Shows it when native unread counts require it | Label definition and assignments |
| **In label list → Hide** | Moves the entry behind **More** | Picker entry and mail |
| **In message list → Hide** | Hides chips beside subjects | Sidebar entry and assignments |
| **Remove label** | Removes the native label after confirmation | Emails and sublabels |

**More/Less** reveals or collapses hidden sidebar entries. A visible child keeps
its ancestor path accessible. A currently selected label remains visible until
you navigate away, even if its unread count reaches zero.

## A label is missing: check the right place

Sidebar visibility and message chips are separate settings. Start by opening
**L** on the affected conversation: a checked label confirms an assignment,
but does not guarantee either display is enabled.

Hiding a label does not remove assignments. Avoid deleting and recreating it to
repair a display issue; that changes the definition instead of its visibility.

## Rename or reorganize several labels

Use **⋮ → Edit** for a parent rename that also updates descendant paths. The
native tag editor edits individual full names and does not perform that same cascade.

For a batch change, select sidebar labels with Shift or Command/Ctrl, open **⋮**
on a selected label, then choose **Edit selected labels…**. Review the proposed
paths before Apply. **Keep current** preserves mixed values. Parent/child pairs
move together once, including descendants; shared colors and visibility apply
only to explicitly selected labels. Duplicate paths and moves into a selected
subtree are rejected. Native tag keys and message assignments are preserved.

Opening the menu on an unselected label edits that label alone. Export a
[label backup](moving-to-another-computer.md) before a large reorganization.

## Find mail or remove an assignment

Click a chip, or activate a focused chip with Enter/Space, to open its native tag
view across folders. This does not require global search indexing. The separate
**×** removes the tag from the conversation rather than opening results.

**Inbox** is a system chip reflecting actual Inbox membership, not a user tag.
Removing its **×** archives the conversation. Use this distinction when deciding
whether to hide a chip, remove a tag assignment, delete a label definition or archive mail.

For the full behavior and synchronization limits, see the [label reference](../docs/labels.md).

## Undo a recent label change

When a label-change notice offers **Undo**, use that notice to reverse the recent
change. Check the reported outcome; an undo can itself fail. This is distinct
from the native `z` command and is not a general rollback of label definitions,
backup restores or all previous changes. A new notice replaces the prior one.
