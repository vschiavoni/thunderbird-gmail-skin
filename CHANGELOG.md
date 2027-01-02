# Changelog

## Unreleased

- Show recipients in the embedded composer as Gmail-style chips with the contact photo or an already verified BIMI logo, the contact name and a remove button; hover for the full address, and press Ctrl/Cmd+Z in the recipients to undo a removal. The pictures follow Thunderbird's own profile picture setting and the BIMI option.
- Align in-window replies with Gmail: recipients share the line of the reply arrow without divider lines, moving to the message folds them, and unused Cc or Bcc lines disappear.
- Remove the X beside Cc and Bcc in new messages too, as in Gmail: an unused line disappears when you move to the subject or the message.
- Keep the sender visible in replies in a smaller size: beside the folded recipients and below the expanded ones.
- Start in-window replies with the quoted message folded behind a “•••” button, as in Gmail; drafts and sent messages always include the full quote.
- Add a “⋮” menu to embedded composers with Print and, for HTML messages, Plain text mode. It follows Thunderbird's own delivery format setting, and drafts reopened in the window keep the format they were saved with.
- Show the attachment icon upright and give the discard button a compact round hover area, as in Gmail.
- Open in-window replies small and grow them with the text, as in Gmail, with a single scroll bar: once a long reply reaches the top, its recipients stay in place while the text scrolls with the conversation. Long links and wide plain text wrap at the edge.
- Remove the lines above the reply buttons and around attachments, and replace the border of a focused reply with Gmail's soft shadow.
- Match Gmail's text size, icons and spacing in the recipients line and buttons of in-window replies, with the same arrows as the reply buttons.
- Warn, as Gmail does, when replying to all would reveal that you received a hidden copy (Bcc) of the message; messages from mailing lists show no warning.
- Open Thunderbird's message header settings from **More actions → Customize…**; the panel closed at once in conversations. Conversations now follow its options to hide or enlarge sender pictures; the standard size, which matches Gmail, stays recommended.
- Stop showing Thunderbird's red and green editing guides around borderless tables, forms and labels in embedded composers and reopened drafts.

## 0.38.0

- Speed up label application and display updated Inbox label chips immediately, reusing bounded Sent metadata and coalescing conversation refreshes.
- Smooth sidebar collapse and expansion without resizing the mail grid on every animation frame; respect reduced motion.
- Add Gmail-style context menus and polished header actions, preserving bulk selection when returning to folders.
- Apply conversation context-menu actions to the complete conversation across Inbox, Sent and Archives, with accurate message counts.
- Keep headerless replies grouped with their conversation across folders.
- Redesign label menus and color selection with custom background/text combinations and shared overrides.
- Hide the active label from rows in its label view; fix overlapping nested-label icons and inherited colors.
- Add Gmail-style Material folder icons, compact sidebar interactions, native tooltip styling and improved pagination controls.
- Improve dark-mode unread rows, selection colors and column-header readability.
- Fix Back and Inbox navigation after same-tab searches and remove empty status rows from single-message conversations.
- Build separate GitHub and Thunderbird marketplace packages, with marketplace lint validation.
- Improve documentation discovery and homepage performance.

## 0.37.0

- Declare Thunderbird 162 compatibility so upgrades no longer disable the extension before startup.

- Show a Gmail-style dashed attachment drop area in embedded composers while dragging files, clearing it on drop or cancellation.

- Highlight hovered conversation label names using their own darker color and lighter text, retaining the removal button’s base color.

- Add an opt-in Conversations setting for experimental preparation, applying changes immediately.
- Experimental: prepare shared conversation metadata after a short hover or keyboard pause; suppress preparation during scrolling and reader opening without loading bodies or changing read state.

- Show live conversation-cache occupancy and pending lookups in settings, with a Clear cache button for manual eviction.

- Make the shared conversation metadata cache limit configurable in Conversations settings (0–1000, default 200), applying changes immediately.

- Share bounded conversation metadata and pending lookups between Inbox rows and the reader, reusing cached membership on opening and invalidating on mailbox changes or memory pressure.

- Add a compact Gmail-style inline reply header, expandable recipient fields, reply-mode switching, and rounded composer corners.
- Add Compact, Native and Comfortable Inbox density presets, retaining Native as the default.
- Show relative message ages in conversation headers and identify your own recipient addresses as “me”.
- Add optional mouse Back/Forward navigation history, disabled by default.
- Clean and crop message previews, and honor Thunderbird’s sender-name display preferences.
- Add optional stronger read/unread row contrast, disabled by default.
- Refresh conversation ordering and displayed dates when new replies arrive.
- Keep explicitly linked replies visible when their subject changes.
- Add search to the single-parent selector when creating nested labels.
- Safely delete selected recipient chips and restore them with Undo in embedded composers.

## 0.36.0

- Keep conversation recipients in a separate header row and make recipient text selectable.
- Use Thunderbird’s native message viewer by default and support folding or reopening the latest message from its header.
- Scope Tag to the active message with its current checkmarks; keep L scoped to the conversation, including related Sent replies.
- Group consecutive Inbox messages with the same sender and subject into one displayed row with a count.
- Restore the native editing context menu in embedded replies.
- Organize settings by category and add links to relevant guides.

- Route the Gmail z shortcut to native mail Undo, including empty lists; honor an available label Undo action first.

- Support label:unread as a status-search alias, including combined and negated queries.

- Focus Thunderbird 161’s actual search input with the Gmail / shortcut.
- Include descendant labels in parent-label searches such as label:confs.
- Fill rebuilt visible Inbox rows before painting to avoid a blank frame after deletion.

## 0.35.1

- Default new search result lists to descending date order, with a setting to show oldest results first instead.
- Keep successor checkboxes unchecked after archiving, deleting or moving from the conversation toolbar, including native conversation archive actions.
- Hide empty folder totals, including the stray zero on expanded account headings, while retaining unread and positive message counts.
- Rebuild the native visible-row buffer after deletion or insertion, coalescing structural notifications and waiting for native row fills before decorating messages.
- Preserve unchanged participant summaries and avoid repeated filter-array allocation during background row updates.
- Keep replies with repeated external-mail warnings and German AW/WG prefixes visible in conversations.
- Restore the message three-dot menu when the compact header hides Thunderbird’s native toolbar.

## 0.35.0

- Stabilize conversation opening by reserving body space, revealing messages after styling and sizing, and preserving reading position during metadata changes.
- Load the selected or first unread message first, deferring other expanded bodies until they approach the viewport.
- Yield background label counts, draft metadata, previews and conversation lookups while opening messages, with shorter processing chunks.
- Keep one small, fully loaded conversation warm for up to eight seconds for faster reopening; evict it on mailbox changes, navigation or memory pressure, and release zoom references weakly.
- Share Inbox row discovery, update conversation counts only on affected rows, and retain unchanged count and draft badges.
- Render eligible plain-text and HTML messages without individual browser contexts. Rebuild sanitized HTML in isolated message roots with bounded formatting rules; retain native viewers for unsupported content, images, attachments and encrypted or signed messages.
- Place deduplicated To/Cc/Bcc summaries beneath senders with expandable details; show sender addresses inline and message actions at the top right.
- Show envelope domains, declared DKIM signing domains and header-reported TLS using Thunderbird’s header-only stream, separately from verified authentication status.
- Preserve HTML text selection and banner borders, make visible URLs and email addresses clickable, and provide conservative quoted-history folding.
- Use consistent proportional reading fonts for plain-text messages, preserve authored HTML fonts, and remove the redundant native header divider.

## 0.34.0

- Publish the conversation-opening, Inbox performance and Thunderbird 161 layout improvements as the 0.34 minor release. Runtime changes match 0.33.2.

## 0.33.2

- Avoid rebuilding the native folder thread view when an embedded message can clone the existing Inbox view.
- Stop rescanning an unchanged Inbox every two seconds when no returned snooze reminder exists.
- Preserve sender column widths when Thunderbird 161 stores column sizes as percentages.
- Reduce repeated Inbox label work with indexed definitions and reuse unchanged chips and participant names.
- Cache parsed participant addresses with a fixed size limit while keeping unread state live.
- Reconcile newly discovered conversation messages with linear lookups while retaining existing viewers.

## 0.33.1

- Extend compatibility to Thunderbird 161.x while preserving the Thunderbird 153.0 minimum.
- Display Gmail-style conversation participants, ordered by their latest messages, with unread participants emphasized and unread conversations on a white background.
- Reduce background rescans for label counts, selection changes, drafts and snooze replies.
- Preserve replies carrying the external-mail warning prefix in their original conversation.
- Limit automatic label inheritance to a newly arrived reply and its verified parent; avoid rewriting historical messages on classification and verify stored-copy Message-IDs.
- Show a bottom-left confirmation after successful archiving.

## 0.33.0

- Speed up Inbox updates after archiving by reusing accessibility position calculations and coalescing overlapping redraw requests.
- Preserve Inbox action controls and unchanged previews across row refills, with shared action handling for recycled rows.
- Clamp scrolling at page boundaries and add a bottom-edge elastic rebound.
- Apply label selections with Enter or Apply; Enter also applies the highlighted search result, while Escape cancels pending choices.
- Add experimental whole-interface zoom covering embedded composer frames, and scale sidebar label icons, arrows and row spacing with text.
- Match the Gmail label palette and use selected colors directly for email label chips, with readable foreground text.
- Separate changed-subject conversation branches in the reader and label scope to limit unintended label propagation.
- Refine checkbox borders and strengthen message-row separators.

## 0.32.1

- Add an opt-in Google fonts setting using locally installed Google Sans for the interface and Google Sans Code for monospaced text, with download links in Settings. Keep composer body text in Arial.
- Refine Inbox typography, spacing, stars, personal level indicators and the settings gear; consecutive checked rows share a continuous selection highlight.
- Smooth trackpad rebound at the top of the Inbox and allow a fresh gesture while the list is still returning.
- Make label-change notifications more compact while keeping Undo and Dismiss available.

## 0.32.0

- Keep newly sent messages in permanent conversation cards, preserving safe rich formatting, links and inline images while the saved Sent copy supplies native actions and metadata.
- Add compact attachment tiles with Open, Save and Save all, native file icons, image/PDF previews and bounded embedded Office document thumbnails.
- Add configurable default Reply or Reply all behavior, including the matching conversation header icon.
- Fix label assignment after sending draft-only conversations and refresh loading label pickers when the exact Sent copy becomes available.
- Separate keyboard navigation from checkbox selection: Up/Down and J/K move a shadow cursor; X toggles selection without losing other checked rows.
- Improve snooze recovery, Snoozed conversation counts and automatic Inbox refresh after server moves; show a returned-snooze notice without changing original message dates.
- Preserve snooze reminder scheduling when closing settings, and improve Betterbird threading and recycled sender rows.
- Match Gmail-style checkboxes and star outlines, scale controls with interface zoom, and use compact label rows with filled disclosure triangles.
- Apply conversation zoom consistently across messages and sent cards, and show the full year on older message dates.
- Avoid redundant full-list rebuilding when returning from a conversation, share label calculations per refresh, and retain unchanged label chips.
- Reuse successful previews in a bounded cache instead of expiring them every five minutes, and remove focus-triggered list redraws.

## 0.31.0

- Block native numeric label commands and conversation-frame label overrides while the embedded composer has focus, including recipient fields and resumed drafts.

- Support `*` wildcards in label searches, including nested paths and label-first indexed queries.

- Filter live labels before indexed full-text searches for label-and-text conjunctions, then intersect native full-text results without incompatible ID constraints (fixing the INTERSECT SQL error), with regression coverage.

- Experimental same-tab search: use Gloda for supported plain-text queries, show explicit result limits with Load more, and identify disabled/unavailable-index fallback.

- Match nested labels by exact leaf name (`label:subtest`) or full path (`label:test/subtest`).
- Execute metadata-only search expressions in one native scan and resolve label keys once per search.

- Experimental branch: opt-in same-tab search with progressive results, Back to mail, cancellation on navigation, and local performance counters.

## 0.30.0

- Extend the compatibility range to Thunderbird 160.x while preserving the 153.0 minimum; add update-feed regression coverage (#43, fixes #42).
- Support multiple embedded composers: opening another draft or conversation minimizes the current editor into a bottom dock while preserving text, attachments and undo history.
- Add configurable automatic read timing: immediately, after 1/3/20 seconds, or never; cancel pending read timers immediately when leaving the conversation.
- Move sidebar display and section-order controls into Settings and remove the native sidebar ellipsis buttons.
- Add the documentation website, searchable guides and interactive demo, with publication from the matching stable release (#41).
- Redesign keyboard shortcut help with a Gmail-style translucent overlay.
- Improve snooze recovery, batching, cancellation and unsnooze safety; display deadlines and integrate cross-account Snoozed views.

- Show red unread dots beside folder and label icons when the sidebar is collapsed, using native unread state without extra scans.

- Require exact Message-ID/References links before automatically inheriting labels from native-thread members, preserving existing assignments.

- Keep label-picker popups anchored to the visible toolbar or fixed list header after archiving or deleting mail.

- Default Thunderbird’s native Show Folder Size setting to off while Thunder-G is active, with restoration on disable.

- Prevent stuck refresh notices by observing native folder completion, avoiding duplicate Inbox updates, and canceling stale feedback on navigation.

- Ignore numeric label shortcuts and the L label picker while focus is inside an embedded composer, including nested and retargeted editor events.

- Prefill the new-label name from the label picker’s search text.

- Show uncolored sidebar labels in neutral gray instead of Thunderbird’s default pink, consistent with message chips.

- Apply labels consistently to whole conversations from the label picker, native tag menus, numeric shortcuts and message chips.
- Let incoming follow-ups inherit existing conversation labels without removing historical assignments or changing read/unread status.

## 0.29.0

- Animate Refresh and show a top loading notice until mail download and folder updates finish.
- Add an Inbox chip to conversations, with Inbox navigation and an archive action.
- Open conversations faster by preserving message viewers during enrichment.
- Return to the message list faster after deleting or archiving a conversation.
- Improve drag cursors and preserve checkboxes when virtual rows are recycled.
- Add optional Gmail-style sidebar label icons and use a plus button with a regular-weight Labels header.
- Make Thunderbird’s new-message symbol optional and hidden by default.
- Avoid bottom-edge elastic scrolling artifacts in the virtual message list.

## 0.28.0

- Add optional personal level indicators beside message stars.
- Show label-change notices with Undo in conversations and the message list’s label picker.
- Count unread conversations in the Labels sidebar.
- Add an active-row stripe, hover dots, and aligned selection checkboxes.
- Reduce scrolling overhead and add elastic feedback at list and page boundaries.
- Keep labeled message text stable on hover (#38).
- Unify colored marker styling and improve click cycling (#37).
- Decode encoded address names in pending reply cards.

## 0.27.0

- Show distinct unread senders in collapsed conversations.
- Count each conversation once in threaded pagination and keep expanded replies on the same page.
- Improve row and checkbox hover styling and show the selection highlight on unread rows.
- Prevent checkbox double-clicks from opening messages and remove the selection counter from the toolbar.
- Open Thunderbird’s standalone composer when an embedded send requires pre-send spell check.

## 0.26.0

- Add common Gmail-style advanced search operators with progressive local message-list results and a “Searching…” indicator. Support address, subject, label, folder, status, attachment, date and size conditions, quoted phrases, boolean groups and exclusions.
- Add optional preview trimming for server-added banners and initial lines.
- Prefer the first unread message preview, falling back to the latest message when all are read, and recover missing snippets.
- Count complete conversations across folders, including Sent replies, while deduplicating physical copies.
- Preserve unrelated conversation-count caches on mailbox changes and ordinary refreshes; coalesce notifications and refresh only affected conversations.

## 0.25.0

- Add settings search, Dock icon customization, toolbar branding, and compact sidebar refinements.
- Open Thunder-G settings from the gear beside Quick Filter.
- Preview the first unread message in a thread and fetch missing previews on demand.

## 0.24.0

- Add a Snoozed folder mode that groups account holding folders in a sidebar section, with matching clock icons and remembered visibility.

- Add built-in conversation snooze with date/time selection, manual time entry and an optional hour/minute picker. Preserve read/unread state and Sent originals, return conversations early on a new Inbox reply, and recover persisted reminders at startup. Date-sorted Inbox views use the return time without rewriting message dates. Thunderbird must be running to process deadlines.

## 0.23.0

- Add optional Gmail keyboard shortcuts for composing, sending, conversation actions, selection and navigation. Off by default; writing fields are excluded from letter shortcuts.

- Match Gmail’s message action order: star, reply, then More, with consistent compact button sizing and keyboard order.


- Add Reply, Reply all and Forward to each conversation message’s three-dot menu. Forward the selected message’s original body and attachments, including earlier messages in the thread.

- Avoid invalidating Sent and draft indexes for unrelated mailbox notifications; reuse the Sent reference index across conversations and release discarded translation elements and incrementally clean their bindings during normal rendering. Ignore unrelated conversation label/security updates.

## 0.22.1

- Upload release assets before publishing immutable GitHub releases. Include the label-backup guide in source archives. Supersedes the assetless 0.22.0 release with the same three merged PRs.

## 0.22.0

- Add label backup and restore under Settings → Import/Export, including account selection, JSON export, a dry-run preview, and restoration of missing definitions and message assignments. Preserve existing labels and report missing or ambiguous matches.

- Show full nested label paths in a flat Gmail-style assignment picker, with aligned checkboxes and no expand/collapse arrows. Keep the sidebar hierarchy unchanged.
- Load the original body and attachments before opening an embedded forward; preserve inline images and leave recipient fields empty.

- Remove the obsolete checkbox offset and reserve separate checkbox/star gutters to prevent overlap after hiding thread-status icons.

- Hide the native thread-status column, including watched/ignored icons, consistently across all accounts and folders. Preserve conversation grouping and subject expand/collapse controls.

## 0.21.0

- Show a startup splash while the visible mailbox becomes usable, then fade it away. Slow startup uses a dismissible waiting card; include English/Italian text, dark mode and reduced-motion support.

- Apply label changes to separate local Inbox/Sent copies of the same Message-ID, and retain reply label inheritance when resuming a saved inline draft.

- Let new inline replies inherit the conversation’s existing labels on their saved Sent copies, including after navigating away from the conversation.

## 0.20.1

- Use the same message-list column layout in every account and folder, including Inbox, Drafts, Sent, Trash and searches. Restore saved native layouts when the add-on is disabled.

- Accept dragged files throughout embedded new-message composers as attachments, using the same native attachment conversion as replies. Preserve text dragging, inline image targets and attachment reordering.

## 0.20.0

- Restore the skin when reopening mail windows and retry panes that finish initializing late.

- Add Gmail-style All, None, Read, Unread, Starred and Unstarred selection controls, with clearer partial-selection behavior and animated row actions.

- Add optional compaction for long conversations and preserve the return path from label views.

- Add English and Italian localization with a live language selector and an Apply recommended settings preset.

- Keep the label shortcut active from selection checkboxes; expand unread conversation messages, exclude them from compact history, and refresh list read-state styling on return.


- Do not create drafts for empty replies: automatic saves and closing the inline composer require new non-whitespace body text beyond the initial quote/signature. Existing drafts still save deletions.

- Prevent native button minimum sizes from expanding composer resize handles over the close button and other title-bar actions.

- Preserve the existing compact composer toolbar and Cc/Bcc placement on the recipients row when using Thunderbird 159’s grid layout.

- Offer Auto draft saving after 1.5 seconds without edits, or fixed intervals of 1, 2, 5 or 10 minutes, in inline and classic composers. Include recipients, subject and attachment changes; defer during IME composition or an active save.

- Load saved MIME drafts directly into the inline composer without opening a temporary native compose window.

- Scroll directly to the resumed inline draft after its editor is ready; cancel the scroll when the user has already navigated elsewhere.

- Adapt embedded composer addressing to Thunderbird 159’s native grid layout, keeping the existing flex layout on earlier releases.

- Extend the supported Thunderbird range to 153–159.x, retaining the existing 153 minimum and compatibility with 154–158.

- Show a red “Bozza” (Italian) or “Draft” beside the sender for saved drafts and conversations with a saved reply draft, including collapsed threads. Update the indicator after draft saves, sends, moves, and deletions. With inline replies enabled, clicking the message opens the conversation and resumes its saved draft below the last message; otherwise open the saved draft in the classic composer; when several drafts match, open the most recent. The red indicator remains plain text.

## 0.19.1

- Keep bottom-posted and interleaved replies visible instead of folding new answers with quoted history, in both immediate previews and saved conversation messages.

- Keep Refresh and the neighboring toolbar action hover backgrounds circular by overriding native minimum button dimensions.

- Align the select-all toolbar checkbox with the message-row checkboxes.

- Match immediate sent-message previews to conversation cards and load the saved message in the same card without forcing a scroll or leaving a blank body during loading.

## 0.19.0

- Open global search results as a styled list by default; add a setting to restore Thunderbird’s timeline and faceted results.

## 0.18.0

- Attach the skin and label shortcuts to newly opened search-result tabs, using the Gmail-style columns in synthetic message lists.

- Edit selected sidebar labels together: shared parent with path preview, color and visibility, preserving tag keys and assignments with collision checks and rollback on errors.

- Forward inline from conversations with immediate message cards and the existing Sending/Sent notification; reconcile the Sent copy by exact Message-ID even without reply References.

- Keep native row-selection checkboxes visible at the start of every folder layout, including Drafts and Sent.

- Add persistent Show, Show if unread and Hide choices for sidebar labels, with More/Less disclosure, parent-path and selected-label protection, native unread notifications and cached hierarchy updates. Message-list label visibility remains independent.

## 0.17.0

- Fix intermittent missing signatures by resolving the embedded native composer’s content window before its editor initialization.

- Wait for Thunderbird’s native body/signature completion before enabling the embedded composer; apply body styling without marking a new draft modified.

- Replace the inbox folder title/count with Gmail-style page selection, Refresh, and a placeholder More button; keep native bulk actions and pagination.

- Restyle the in-window composer with a compact Gmail-like title bar, modal expansion, editor-preserving minimize/restore, simpler recipient/subject rows, bottom formatting controls and a recoverable Discard draft action.

- Open the existing New label panel from the Labels sidebar button without requiring or tagging selected messages.

- Use Compose and Labels in the sidebar, with “Create new label” as the label-list options tooltip.

## 0.16.1

- Make conversation sender names and email addresses selectable without toggling cards; show a “via” domain when the message provides a distinct Sender header.

- Allow selecting and copying the subject in the conversation reader.

## 0.16.0

- Keep the native editor rendered during inline sending to prevent initialization failures. Wait for native transport callbacks, recover terminal startup errors, and make the composer Close action save a draft before closing.

- Make send notices compact, dismissible and positioned above composer controls; include native failure details and automatically dismiss completed/error notices.

- Wait for native send/save completion before recovering a failed send as a draft, and clear stale failure notices after a successful manual or automatic draft save.

- Show inline replies immediately with Sending/Sent feedback and a Gmail-style bottom-left notice; automatically save failed sends as native drafts, retaining the editor if recovery fails. Replace routine inline-send progress dialogs while preserving security and authentication prompts.

- Show newly saved sent replies immediately in the open conversation, without reopening the thread.

## 0.15.0

- Fix live Gmail authentication cleanup after native OAuth completion and use the mail window’s network globals for label fetching.

- Add an optional Gmail label importer in settings: external-browser Google sign-in, verified account identity, custom-label selection and nested native tags under a configurable parent.
- Default to dry run with per-path create/skip/conflict reporting, branch exclusions and explicit import; recheck the local plan before writes, preserve existing labels and support safe retries after partial failure.
- Keep Google credentials/tokens session-only, request no Gmail message scope, and document the optional Desktop OAuth client setup. Live Google sign-in, full dry run and a small repeat-safe native import validated in an isolated Thunderbird 153.5.1 profile; the optional client configuration is still required.

## 0.14.0

- Enable native updates from stable GitHub Releases with versioned downloads, SHA-256 checks and compatibility bounds.
- Add a stable-release workflow and reproducible XPI/source packaging; refuse to replace different published assets.
- Use extension-bundled styles for new installs and provide backed-up legacy CSS migration with conflict checks.
- Route reader zoom to message content, including conversation cards and separate message windows.
- Hide pagination artifacts, open threaded views collapsed and route message-body context menus to the correct message.
- Add installation, update, label and development guides while retaining the 0.13.0 label and column-header features.

## 0.13.0

- Move attachment indicators immediately before the date.
- Make the label assignment panel more compact.
- Redesign the label color palette with text previews.
- Hide column headers by default, with a setting to restore them.

## 0.12.0

- Make message and conversation label chips open their exact native tag view, with tooltips and keyboard access; preserve the separate remove action.

## 0.11.0

- Constrain sidebar label menu buttons to 28 pixels at the right edge; preserve space for label names and message counts.

- Add a hover/focus three-dot sidebar label menu with colors, message-list visibility, subtree editing, removal confirmation and sublabel creation.

- Add expandable nested native labels in the Tags sidebar and label picker, searchable by full path.
- Add a New label panel with a parent selector; preserve existing tag keys, full-path chips and conversation-wide application.


### Added

- Label picker headings show whether changes apply to one message, selected
  messages or the entire conversation, with its message count and sent replies.
  A subtle marker identifies the active message targeted by numeric tag shortcuts.
- Floating composers remember their chosen size across messages and restarts,
  adapting to the available space beside the sidebar. Size preferences are saved
  after a resize gesture, not on every pointer move.

- Optional thread connection lines in the native message list. Enabled by
  default and configurable under Inbox, with immediate updates. Connectors follow
  expanded native thread boundaries, end at each thread’s last reply and leave
  collapse controls, columns, indentation and pagination unchanged.

- Extension homepage links to the main GitHub repository in the manifest and
  settings header.
- Redesigned settings with the bundled logo, version, section navigation,
  accessible switches, compact expandable explanations, light/dark layouts and
  visible save/error feedback. Experimental-feature and BIMI download notices
  remain visible beside their controls.

- In-window draft status for native manual save and configurable autosave:
  Saving…, a green ✓ Saved only after confirmed success, Unsaved changes after
  edits, and Save failed on errors. Editing during autosave cannot leave a stale
  Saved confirmation. Native signatures, attachments and Drafts folders are retained.
- Resizable floating composers with top/side edge handles, a visible corner grip
  and keyboard resizing. Sizes stay within the message area beside the sidebar
  and are retained across detach/return transitions.

- Shared in-memory preview cache for the message list and conversation reader:
  up to 300 short text previews, expiring after five minutes, with local reads
  reused across consumers and replacement-message checks.
- A bounded 30-second cache of local Sent summary metadata, sharing concurrent
  scans and invalidating on message/folder changes. No message bodies are stored
  in this cache or downloaded for preview generation.

- Separate, off-by-default **Compose new messages in this window** setting.
  Write opens the native composer in a detached panel, expandable within the
  message area without opening a new tab or covering the folder sidebar. Uses the
  selected folder's identity, native signatures, attachments, draft handling and
  a separate-window control. Existing unsent replies/messages are focused instead
  of replaced; newsgroup posts retain native behavior.

- Opt-in Gmail-style conversation reader, independent of Thunderbird Conversations,
  with local-index grouping and a folder-thread fallback. Includes discovered sent
  replies, compact message cards, account/contact avatars, subject labels, native
  message bodies and attachments, printing, and reply actions below the messages.
  The most recent message stays expanded.
- Configurable inline Reply and Reply all using Thunderbird's native composer,
  account identity, signatures, formatting, attachments and draft machinery.
  Replies start below the conversation, can detach into a floating panel and
  return inline, or transfer through a saved native draft to a separate compose
  window. Navigation preserves an open reply; closing honors native draft prompts.
- Configurable native draft autosave interval, with restoration of prior native
  preferences when the feature is disabled or unloaded.
- DKIM status chips for verified, unsigned, failed and unchecked messages, using
  the optional local DKIM Verifier compatibility bridge. The separate DKIM button
  is hidden; ordinary DKIM Verifier installations do not provide this bridge.
- Opt-in BIMI domain logos with explicit disclosure of DNS lookups and logo
  downloads, bounded caching and fallback avatars. Only the advertised logo is
  downloaded; no external logo lookup service is used. See documentation/content/integrations/README.md
  for provider requirements and validation limits.

### Changed

- Move setting descriptions from the README to [the settings guide](documentation/content/docs/settings.md),
  with defaults and short explanations for each option. Include the guide in source bundles.

- Start the native message viewer while conversation-index and Sent lookups are
  still running. Reuse the viewer when membership is unchanged; conversation-wide
  labels and footer replies wait for the complete scope, including sent replies.

- Renamed the extension ID from `inline-labels@local.gmail-skin` to
  `thunder-g@vschiavoni`, matching the Thunder-G name and primary author. Updated the installer and optional
  DKIM bridge allowlist. Thunderbird treats this as a different add-on: uninstall the previous extension,
  then install the new Thunder-G package. Add-on-local settings do not migrate
  automatically; native messages and tags are unaffected.
- Experimental conversation and inline-reply features require disabling Thunderbird
  Conversations because conversation handling is now built into Thunder-G.

- Pagination uses Thunderbird's original virtual message list. Controls sit beside
  Quick Filter; page size is configurable and native font-size shortcuts remain
  available outside text fields.
- Copy view also copies native column visibility and order to the destination,
  respecting the selected descendant scope. The native Copy columns command and
  outgoing-folder From/Recipient handling remain available.
- Reply-panel controls use visible labels and panel/window icons instead of
  standalone arrows. The attachment paperclip is rotated 90 degrees.
- Per-message More uses a spaced vertical-ellipsis button. Conversation labels sit
  beside the subject, with removable chips and compact message headers.

### Fixed

- Keep message-list labels visible when row actions appear in narrow panes.
  Smart actions occupy space only on hover or keyboard focus. Settings save
  confirmations dismiss automatically while errors remain available.

- Avoid refitting columns and repainting pagination when only row text, tag chips
  or previews change. Reuse date formatters and unchanged chips, skip redundant
  paging/style updates, and stop retaining detached date cells from recycled rows.

- Make each thread-arrow activation toggle once, including rapid repeated clicks
  and button activation. Keep native expansion, selection and keyboard behavior,
  enlarge the click target without moving the icon, and cancel queued reader opens
  when the arrow is used. Refresh page boundaries on native thread-change events.

- Keep the final Date column divider visible and enabled beside the column picker.
  Dragging the Subject divider redistributes space to Date during the drag and
  saves the balancing width through native column storage without overflowing
  the mail pane.

- Stop pagination from reopening collapsed threads on every repaint. Page totals
  count the messages inside collapsed threads while scrolling uses visible rows.
  Threads crossing page boundaries remain reachable, and explicit page selection
  reveals only affected threads to avoid selecting hidden off-page messages.

- Anchor the embedded composer attachment picker to the main mail window on
  macOS so the native file chooser opens correctly. Native attachment conversion,
  multiple-file selection and the last attachment directory are preserved.

- Hide the page scrollbar while the conversation replaces the message list.
- Keep extension startup available with safe defaults if optional preferences
  cannot be loaded; read all startup preferences together.

- Size the message-list scrollbar to the current page, reset it on page changes,
  and hide it when the displayed messages fit without scrolling.

- Prevent macOS compose-toolbar titlebar offsets from overlapping the embedded
  composer footer; keep its surface opaque and clipped to the panel.

- Pagination totals and page boundaries preserve all native message rows, including
  expanded threads. Short final pages no longer retain a full page of blank space;
  switching pages resets scroll without a smooth-scroll animation.
- Resizing the last column keeps the table within the pane. Responsive sizing reads
  native saved widths instead of overriding them with stale preferences. The reader
  no longer forces checkbox-column visibility/order or hides native Tag/Spam columns.
- Conversation-wide L label operations include resolved sent replies; individual
  message tag shortcuts target the opened message rather than the first message.
- Read/unread actions use current message flags, including mixed selections and
  delayed automatic marking. Failed draft transfers retain the embedded reply.

### Validation

- Regression checks cover label scope and active-message targeting, floating-size
  persistence, viewport limits and settings confirmations. Successful settings
  feedback dismisses after 3 seconds, or 6 for explanatory text; errors remain visible.
- Live Thunderbird checks confirmed that closing and reopening an empty
  new-message composer restored the resized dimensions with the sidebar visible.
  No mail was sent.

- Live Thunderbird performance checks covered scrolling, folder/page changes,
  repeated thread-arrow clicks and the 19-message final page. The page scrollbar
  followed native scrolling, columns stayed within the pane and the sidebar
  remained visible. No list mutations occurred during a five-second idle check;
  a clean restart recorded no Thunder-G script errors. A 40-step scrolling check
  kept individual row fills below 2 ms in the optimized run; this is a smoke check,
  not an application-wide speed guarantee.

- Performance regressions check that cell/preview updates schedule no column or
  page work, scrolling does not rewrite the page announcement, unchanged chips
  are retained, and 500 date rows use four formatters. A local isolated benchmark
  of 300 dates improved from about 15 ms to under 1 ms across five warmed runs;
  this measures date formatting, not application-wide responsiveness.

- Live Thunderbird checks covered thread-arrow button activations with click
  counts 0–3, native Left/Right keys and collapse/reopen on the first and second
  pages. Every activation changed the thread state once and message totals stayed
  unchanged. Regression tests also cover canceling queued reader opens and native
  structure changes with unchanged row counts.

- Live Thunderbird checks confirmed immediate thread-guide on/off updates, native
  collapse/reopen behavior and next/previous pages with unchanged message totals.
  The redesigned settings and bundled logo were visually checked at normal width
  and a temporary 560px viewport; the original width was restored afterward.
- Settings checks cover manifest metadata, control/label wiring, packaged local
  logo assets, all preference groups, autosave dependencies and save-error rollback.
- Live Thunderbird checks confirmed the native one-minute autosave setting,
  Saved after actual draft success, clearing confirmation on new edits,
  manual Save draft, floating resize with the sidebar visible and expansion/return.
  The native autosave handler was invoked directly for the check; no mail was sent.
  Regression tests cover failure with an existing draft URI, edits during autosave,
  native field updates, viewport limits, pointer capture, keyboard resize and cleanup.
- Live Thunderbird column checks covered the exposed final Date divider,
  redistribution from Subject to Date, native width persistence and retaining
  the resized layout across next/previous page changes. The table stayed within
  the mail pane. Regression coverage includes native divider re-enabling,
  explicitly fixed columns, drag-time balancing and cleanup.
- Live Thunderbird collapse/reopen/collapse and next/previous-page checks kept
  the thread closed and the full message count unchanged. Automated regressions
  cover collapsed threads spanning pages, native group headers and exact-page
  bulk selection.
- Cache regressions cover shared preview reads, identity changes, expiry and LRU
  eviction; shared Sent scans, invalidation and retention limits; and early native
  rendering without exposing incomplete conversation-wide label/reply scope.
  Live Thunderbird opening/reopening checks completed with no Thunder-G errors
  recorded. No before/after latency benchmark has been claimed.
- Follow-up Thunderbird checks covered all 15 pages of a 1,430-message folder,
  page-relative scroll limits, a 19-message final page, and hiding/restoring the
  page scrollbar when switching between list and conversation.
- New-message checks covered detached/full-area transitions with the folder
  sidebar visible, preservation of edited text, and native Cancel/Discard prompts.
  An inline-reply test confirmed the native file chooser opens and a synthetic
  attachment survives detach/return transitions. No messages were sent.
- The existing local DKIM bridge prototype was rebuilt for the current add-on ID;
  a real signed-message check returned the provider's verification result. This
  does not establish compatibility with unmodified DKIM Verifier releases.
- 89 automated tests pass, covering pagination, column sizing and copy scope,
  conversation labels, read/unread state, compose lifecycle, DKIM bridge and BIMI.
- Live Thunderbird checks covered inline/floating transitions and transfer to a
  native compose window with identity, recipient, subject and quoted body intact.
  Attachments were saved/reopened in a native draft; attachment transfer through
  the new separate-window action and the cross-account Copy view workflow still
  need live confirmation. Native signature text was not configured in the accounts
  used for testing. No messages were sent.
- Betterbird was not tested or changed during this work. Compatibility with
  third-party compose add-ons and the full supported Thunderbird version range
  remains unverified. Live Thunderbird checks confirmed the current-page
  scrollbar and the 19-message final page. A live new-message check confirmed Write
  opens the native composer inside the current mail window; new-message attachment,
  draft and separate-window transfer checks remain pending.

## 0.8.0

- Renamed the companion to **Thunder-G**, with a new icon, refined Gmail-style
  controls, Previous/Next navigation, local previews, and row actions that occupy
  space only on hover or keyboard focus. Added responsive inbox columns and
  compact actions for narrow mail panes, while allowing native manual resizing.
- Styled Conversations with compact headers, per-message and subject tag chips,
  individual tag removal, print/forward icons, and extended light/dark support.
  Tag chips in the list and conversations use coordinated
  pastel backgrounds and colored text, with a lighter text palette in dark mode.
- Fixed bulk-mode control visibility, hover-action interaction, and conversation
  chips refreshing after native tag changes. Removed redundant space below
  message tags. Preserve the user’s Today Pane
  setting and its native toggle. Added an optional, reversible setting to hide
  the Today Pane completely. Improved selection cleanup,
  navigation, preview lifecycle and startup readiness; improved uninstall
  recovery and added local release tooling. Accepts Thunderbird 153–158.x;
  cross-version and full visual verification remain pending.

## 0.7.2

### Conversation-wide labels

In an **open conversation**, L / Label as applies or removes the label on every
message currently displayed by Thunderbird Conversations, including sent replies
and messages stored in other folders. Checkbox checked/mixed states use that same
scope. Existing tags and native storage are preserved. Writes are grouped by
folder, using Thunderbird's own add/remove keyword operations; list selection is
not changed to reach Sent. The label picker in the inbox list retains its previous
native selected-message scope. This release does not merge PR #1.

The extension resolves Conversations' message IDs with Conversations' own message
manager. If the conversation is loading or any displayed header cannot be resolved,
the picker asks you to retry rather than silently tagging only the inbox subset.
If navigation or the conversation membership changes while the picker is open,
the previous scope cannot be updated. Cross-folder writes are not atomic: an error
is shown if a folder rejects an update; previously successful writes may remain.
Create new in the conversation uses the same full-conversation scope.

This acts on existing displayed messages, not future replies or undiscovered mail.
It does not add cross-client Exchange tag synchronization. Individual controls in
third-party add-ons may still use their own per-message/selection scope; use L or
the skin's Label as button for conversation-wide tagging.

Validation: all 15 automated tests pass, covering Inbox/Sent identity resolution,
duplicate headers, incomplete scopes, exact per-folder add/remove operations,
write failure propagation and prior label-picker behavior. In the isolated UI,
the picker resolved the displayed conversation's native headers. Full end-to-end
live discovery of an outgoing Sent reply was not verified: the fresh offline test
profile's global index remained empty. No real-mail tags were changed for testing.

## 0.7.1

### Gmail-style label panel

The L picker now reads **Label as:** and follows the supplied Gmail reference:
plain square checkboxes without color dots, regular-weight heading, a wider panel,
compact rows, underlined search with a magnifying glass, and a divided footer.
**Create new** opens Thunderbird's New Tag dialog; **Manage labels** opens its tag
settings. Native tag metadata, immediate application, search and keyboard navigation
remain unchanged. Theme colors follow Light/Dark. The list scrolls independently of
the heading/search/footer. Ordering remains Thunderbird's existing tag order.

Validation: 13 automated tests pass, including heading and footer native-command
routing. In Thunderbird, L opens the panel, the heading/footer appear, searching
filters labels, and Create new opens New Tag (cancelled without changing tags).

## 0.7.0

### Searchable label picker

Select one or more messages, or open a conversation, then press **L** (without modifiers).
The Labels toolbar button opens the same picker. Type part of a label name to filter;
search ignores case and supports Unicode names. Use Up/Down to navigate, Space to
check or uncheck the focused label, and Escape or a click outside to close.

Changes apply immediately through Thunderbird's native tag command to the current
selection. Checked means every selected message has the label; mixed means only
some do. Checking a mixed label applies it to all selected messages. Existing tag
names, keys, colors, and assignments are preserved. Changing folders or selection
closes the picker so it cannot act on a stale selection.

Bare L replaces Thunderbird's Ignore Subthread shortcut in the mail browsing pane.
It does not override typing in search fields/editors, modified shortcuts, or other
tabs. This shortcut is part of the desktop skin; it does not add an iOS shortcut or
change the account's existing tag synchronization support.

Validation: 13 automated tests pass, including search, shortcut guards, legacy/mixed
tag states, native bulk add/remove delegation, stale selection rejection and focus
restoration. Live Thunderbird checks cover opening from list/conversation views,
search matches/no matches, arrow navigation and Escape. Real mail tags were not
changed during testing.

## 0.6.0

### Dark mode

Choose **Tools → Add-ons and Themes → Themes → Dark → Enable**. Light restores
the light palette; System theme — auto follows the operating-system appearance.
The skin responds to the theme's `prefers-color-scheme` setting without a restart
once its CSS is installed. Dark surfaces cover the sidebar, message list,
heading, compose button, selection, and reading/bulk action bars. Inline label
chips use darker tints with light text; tag definitions and colors are unchanged.
High-contrast mode retains native colors.

Conversations supplies its own existing dark header/card styles. The skin does
not invert or rewrite email HTML bodies: those remain subject to Thunderbird's
message-color settings and the message author's explicit colors. Third-party
add-on toolbar icons and custom themes may need their own adjustments.
Nine existing regression tests pass. Manually verified live Light/Dark switching, dark list/labels, dark selected rows and bulk toolbar, loaded conversation cards and reader toolbar, Back navigation, and return to Light. The original Light theme was restored after testing.

## 0.5.0

### Compact dates

The message-list Date column shows a time for messages dated today, abbreviated
month/day for other messages in the current year, and includes the year for
older mail. Formatting follows the UI language and the computer's local time
zone. Hover reveals the full weekday, date, year, time (including seconds), and
zone. Dates refresh at local midnight and when the window regains focus.

This changes only rendered text and tooltip data, not message timestamps or
sorting. The Received column and conversation-reader timestamps remain native.
The renderer preserves native row accessibility descriptions and removes its
hook, timers, and display changes on shutdown. Nine tests pass, including local
midnight/year boundaries, invalid dates, virtual-row reuse, tooltip translation,
and restoring native strings. Live Thunderbird cells were verified to display
short dates with full timestamp tooltips.

## 0.4.2

Native header/row checkboxes are consistently 18 px, with stronger hover and
checked-state contrast. Selected rows keep a light blue #c2dbff background on
hover and when focus moves to the toolbar. High-contrast mode retains native
selection colors. The bulk toolbar replaces the folder heading while selecting,
rather than inserting a second heading row. Clearing selection, opening the
reader, changing folders, or disabling the companion restores the heading.
Seven regression tests pass. Live UI checks covered compact checkbox appearance,
selected-row color, multiple selection, toolbar placement, and heading restoration;
no archive/delete/move/tag operations were executed during verification.

## 0.4.1

Arrow-only Back button with accessible name and tooltip. Consistent 20 px SVG
icons inside 36 px circular buttons, 2 px spacing, and vertical separators
between navigation, mail actions, follow-up actions, and move/labels. Bulk
selection uses an X icon for Clear selection and retains the selected count.
The 44 px bar keeps visible keyboard focus and a distinct disabled state.
Verified the reading bar visually, Back returning to the list, bulk selection,
and clearing selection in Thunderbird. Seven regression tests pass; no mail
mutation was executed during UI verification.

For a portable rollback, keep the source ZIP for your previous release. Quit
Thunderbird, uninstall using the installer from the currently installed release,
then install the previous release. This applies to profiles managed by the
portable installer; local development rollback scripts are machine-specific and
are intentionally excluded from public packages.

## 0.4.0

The native selection checkbox column is visible before the star controls. Tick
individual rows or use the column header to toggle selection of the current
view. Selection uses Thunderbird's native thread semantics, including child
messages when a collapsed thread is selected. Checking rows keeps the reader
closed and displays a bulk toolbar for archive, spam, delete, unread, move, and
labels. The clock is disabled for multiple messages because Follow-Ups schedules
one message at a time. Clear selection hides the toolbar. A checked label means
all selected messages have it; selecting an unchecked label applies it to all,
and unchecking a checked label removes it from all. Mixed tags appear unchecked.

Verified two-row selection, correct count, label menu, and clearing in the live
inbox without executing mail mutations. A mock regression test verifies that
Archive receives the native multi-message selection. Column visibility/order
changes are applied while the companion runs; its saved in-memory originals are
restored on shutdown.
