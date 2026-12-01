# The embedded build of Telegram Web K

This is a modified version of [Telegram Web K](https://github.com/morethanwords/tweb), changed by Viya-Tech starting 2026-11-06. It is released under the same GPL-3.0 licence (`LICENSE`). Upstream's work is unchanged except for the files listed below.

The changes switch on only with `VITE_EMBED=1`. Without it, the app is the upstream client. Nothing in them names a product or a company: the app that frames this tab is "the host app".

## What it does
The app runs as the Telegram tab inside a host app, on the same origin. In development the host runs on its own dev server, and `VITE_EMBED_HOST_ORIGIN` names the origin the tab trusts besides its own.
- **Locked until you sign in to the host app.** The tab waits for the host's `session` message, and the stored Telegram session is encrypted with Web K's own passcode lock.
  - The passcode is a key the host's backend keeps for this person on this browser. The host hands it over after every sign-in, so the tab opens without a QR code.
  - Signing out of the host locks every Telegram tab of the browser.
  - If someone else signs in on that browser, their key can't open the stored session, so it's wiped. Telegram's session on the server isn't touched.
  - **Never a blank tab.** "Opening Telegram…" shows from the start of boot until the tab is unlocked. Each step after the host's session arrives (the settings read, the key check, the unlock, the wipe) has 10 s (`timedStep`). One that doesn't answer (a database another tab or an old worker holds open, a worker that never replies) shows "Telegram couldn't open its saved session" with Try again and Reset Telegram tab, and tells the host (`stuck`).
  - **Reset** (`resetTab.ts`): stops this tab's worker, then deletes Web K's service workers (under its own path), caches, IndexedDB databases and localStorage keys, and reloads. That signs this browser out of Telegram, not Telegram's session on the server. The host app's own storage is never touched. While another tab holds a database open it says "Close this app's other tabs to finish", and finishes once they're closed.
  - **A wipe that doesn't reload** (the worker's log out never brings the reload) is finished the same way a few seconds later.
  - Every step logs to the console as `[EMBED] <step>: …`, so a pasted console says where opening stopped.
- **One sign-out for everything.** When Telegram ends the tab's session (you log out, or terminate the session from your phone), the tab tells the host, which signs out everywhere.
- **Linking.** After a Telegram login, the tab compares the account with the one the host has linked.
  - If nothing is linked, it asks Telegram for the bot's mini-app proof (`initData`, set with `VITE_EMBED_LINK_BOT`) and offers it to the host.
  - If a different account is linked, it says so.
- **One account per tab.** "Add account", the lock button and the Passcode Lock setting are hidden, because the tab's passcode isn't the person's to set.
- **Bleno mode.** Typing `@bleno ` at the start of a message, or picking Bleno's row (its logo, "Bleno", "Ask about this chat") from the @ list, fades Telegram's input bar out and Bleno's card in where it was: a frame of Bleno's `/sheet` page (`VITE_EMBED_BLENO_URL`), drawn by Bleno in its own design tokens, with a one-line header (logo, "Bleno", the chat, ×), the talk, and Bleno's own composer. It grows up over the chat as the talk grows, to 60% of the chat or 35rem, then the talk scrolls. × or Esc gives the bar back, with its draft. The @ row spans the input, at Telegram's helper-row height (`$chat-helper-size`).
  - Bleno sees the open chat: its name and the latest 50 messages, and more, a page at a time, when it asks.
  - It may take a file from the chat: spreadsheets and documents only (`xlsx`, `xls`, `xlsm`, `csv`, `tsv`, `ods`, `pdf`, `docx`, `txt`), 5 MB at most, 3 a question. The tab checks the type and size again before downloading.
  - It may post into the chat as you, but only after you say Send in Telegram's own confirm, every time.
  - "Add to Bleno" in a message's menu opens the sheet and hands it that message and its file.
  - The host's access token is passed to the sheet in memory only.
- **Groups and the host's tasks.** Both ways, groups only (basic groups and supergroups, forums too; never a private chat or a broadcast channel).
  - "Add to a task" in a group message's menu sends the host that message (`task-update`): the group, who wrote it, when, its text and the text it replies to. The host shows its own picker of the open tasks of the site linked to that group, and adds the message to the one picked. The tab shows nothing more. Not for a message that isn't on the server yet (still going out, failed, or this tab's own), nor for protected content (the chat's or the message's no-forwards, as for Copy and Forward); the replied-to text is left out when that message is protected.
  - When someone posts a task update in the host app with "Send to group", the host asks the tab to post it (`post-to-chat`), and it goes to the group as the Telegram account signed in here, not a bot. There's no "Send to …?" confirm (unlike Bleno's posts): the person already pressed Send in the host app, and the tab may be hidden (docked closed) with no one to answer it.
  - Only while a Telegram account is signed in and unlocked here, and only as the account the host has linked to the person (any account while none is linked yet); otherwise the tab answers `locked`. Another account here (the tab says `wrong-account`), a link to another account later, or the tab switching accounts stops the posts until they're checked again, and each post checks once more that the account is still the one they were let for. If the host signs out, or someone else in, while the tab unlocks, the tab locks instead. There's no bot to fall back on. The tab tells the host which it is (`telegram-state`) each time it changes, and whenever the host asks (`state-request`): signed in (with that account) once the tab is unlocked, the account's chats are up and it may post, signed out when it may not, or when the tab locks, gets stuck opening, logs out of Telegram (or the phone ends the session), or opens on Telegram's sign-in screen.
  - Once every check has passed, the tab opens the group (as a click on it in the chat list does; a forum in its all-messages view, at the replied-to message for a reply) and then sends, so the person watches the message arrive. An open group isn't opened again. The opening is only to see it: the post goes out even if it fails, and waits for it 1.5 s at most.
  - The host's text goes as it is: no markdown is read out of it (`noMarkdown` on `sendText` and `sendFile`). A post may end with a link (`link`): its text on a last line of its own, tappable, opening the url (a text-url entity the tab makes; no raw url shows). A url Telegram can't take (localhost, a bare name, an IP address) goes as plain text, `<text> <url>`, from the start; one it refuses anyway is taken out of the chat and sent once more that way.
  - A post may carry files (`files`, up to 10, each up to 50 MB, 100 MB in all), sent after the text in order, as the account: images (JPEG, PNG, WebP) as photos, a GIF as a document (Telegram takes none as a photo), Ogg voice notes as voice messages (with their length when the browser can read it), other audio as audio (a WebM recording too: Telegram's voice notes are Ogg/Opus), the rest as documents. The text (with its link) is the first file's caption when it fits the account's caption limit (1,024 characters, more with Premium), else a message of its own before the files. A failure stops the post there (`failed`): what went out stays, and nothing is sent again. A file that takes more than 10 minutes is answered `failed` but may still arrive later. The whole text, with its link, is never more than one message (4,096 characters): the host's text is cut (with …) to leave the link its line.
  - A post can answer a message of the group (`replyToMessageId`, its server id): it goes as a reply to it. Not in a basic group since upgraded, whose old messages its supergroup doesn't have: there it goes as a plain post. Each part is found again by its own temporary id, so a refused link takes out only that message.

## Files
- **New:**
  - `src/lib/embed/`: `constants.ts`, `types.ts`, `bridge.ts` (messages to and from the host), `hostWindow.ts` (which window is the host's), `sessionRules.ts` (whose session opens the tab, whose account may post), `tabLock.tsx`, `steps.ts` (time limits and `[EMBED]` logs), `resetTab.ts`, `proof.ts`
  - `src/lib/embed/bleno/`: `blenoMode.ts` (the swap, the card and every flow, as RxJS streams), `sheetChannel.ts` (the frame's messages, checked), `chatContext.ts`, `chatFile.ts`, `fileRules.ts`, `postBack.ts`, `blenoHelper.ts` (the @ row), `blenoLogo.ts` (Bleno's mark, bundled as `src/assets/bleno.svg` so it shows even when Bleno's app is down; also the icon of "Add to Bleno"), `blenoUrls.ts`, `trigger.ts`, `typedInput.ts` (whether a change was typed: the editor's own input event doesn't say), `constants.ts`, `types.ts`, `blenoMode.module.scss`
  - `src/lib/embed/clipText.ts` (text cut to a length, for Bleno and the tasks), `telegramState.ts` (what the host is told of the account, once per change)
  - `src/lib/embed/tasks/`: `taskUpdate.ts` ("Add to a task"), `postToChat.ts` (the host's posts, as the account), `taskMessage.ts` (which messages can go on a task), `hostRequests.ts` (`post-to-chat` and `state-request`, checked), `openGroup.ts` (the group opens before a post), `postContent.ts` (the text with its link, each file's kind, caption or not), `sendPost.ts` (the text and each file sent, and waited for), `chatIds.ts` (Bot API chat ids, both ways), `constants.ts`
  - `src/components/embed/lockedScreen.*`
  - `src/tests/embedBleno.test.ts`, `src/tests/embedTabLock.test.ts`, `src/tests/embedTasks.test.ts`, `e2e/chatInputEditorBlenoTyping.spec.ts` (the editor suite: typing reaches the box as a trusted event before the editor's own)
- **Changed:**
  - `src/index.ts`: the gate before the passcode check, "Opening Telegram…" from the start of boot, and `telegram-state` signed out on Telegram's sign-in screen
  - `src/pages/bootstrapIm.ts`: the after-sign-in check
  - `src/lib/mainWorker/index.worker.ts` and `mainMessagePort.ts`: the `embedLock` task, sharing auto-lock's code
  - `src/components/sidebarLeft/index.ts` and `src/components/sidebarLeft/tabs/privacyAndSecurity.tsx`
  - `src/components/chat/input.ts`: the Bleno helper, the `@bleno ` call (typed only, `watchTyping`) and the @ branch
  - `src/components/chat/contextMenu.ts`: "Add to Bleno" and "Add to a task"
  - `src/lib/appManagers/appMessagesManager.ts`: `noMarkdown` on `sendText` and `sendFile`, so the host's text is sent as it is; `randomId` on `sendText`, so the tab knows its own message again
  - `src/lang.ts`: the `Embed.*` and `Bleno.*` strings
  - `src/env.d.ts`, `package.json` (`rxjs`)
  - `scripts/import-graph.budget.json`: the new modules on the boot path (`reloadPage` 445: +14 for the tasks, the Telegram state, the host's window and account rules, opening the group and sending files (which put `chatType.ts`, `objectUrl.ts` and `objectUrlScope.ts` on the path too), on top of 431 the Bleno modules had already reached)

## The sheet protocol
The tab talks only to its own sheet frame: it posts with the sheet's origin as the target, and takes a message only from that frame's window, from that origin, with `source: "bleno-sheet"`, every field checked (`parseSheetMessage`). Its own messages carry `source: "telegram"`.

| Direction | Message | The other side does |
| --- | --- | --- |
| sheet → tab | `ready` | Answers with `session`, `theme` and `chat` |
| tab → sheet | `session` (`signed_in` with `accessToken` and `user.id`, or `signed_out`) | Bearer for the Bleno server; signed out closes the sheet |
| tab → sheet | `theme` | Follows Telegram's day or night |
| tab → sheet | `chat` (`{ key, title, kind }` and the latest page) | One conversation per chat `key` |
| tab → sheet | `draft` (`text`) | "@bleno what's late?" puts the question in Bleno's box |
| tab → sheet | `added` (`{ message }`) | "Add to Bleno": a chip, and its file taken at once |
| sheet → tab | `resize` (`height`) | The card's height (header, all of its talk, composer); the tab keeps it within 60% of the chat and 35rem |
| sheet → tab | `close` | Gives Telegram its input bar back |
| sheet → tab | `history-request` (`requestId, before, limit`) | `history` (`page`) or `refused` |
| sheet → tab | `file-request` (`requestId, ref`) | `file` (the Blob) or `refused` (`reason`) |
| sheet → tab | `post-request` (`requestId, text?, file?`) | Telegram's "Send to …?" confirm, then `posted` (`ok`) |

The host's own protocol (session, theme, windows) is documented in the host app's `AGENTS.md`, under "Embedded apps".

## The host's task messages
The tab takes the host's `post-to-chat` and `state-request` only from the host's own window (the frame's parent, or the popup's opener: the message's `source` window, not only its origin) at a trusted origin, never from the channel, which any page of the origin (Bleno's sheet among them) can use; with `source: "host"`, a string `id`, once, every field checked (`parseHostRequest`); a malformed one is dropped unanswered. `session` still comes from a trusted origin or the channel, as a sign-out has to reach every tab. The tab's `task-update`, `telegram-state` and `chat-posted` go only to the host's window, never on the channel; its other messages (`ready`, `signed-out`, `link-offer`, `wrong-account`, `stuck`) to the window and the channel, as before. Chat ids are Bot API ids, as the host stores them: a supergroup `-100` and its channel id (`-(10^12 + id)`), a basic group `-` and its id. Message ids are the server's (Bot API `message_id`).

| Direction | Message | Fields |
| --- | --- | --- |
| tab → host | `task-update` | `chat: {id, title}`, `message: {id, sender, senderUsername, date, text, replyToText}`: `sender` the writer's name (`''` when unknown), `date` unix seconds, `text` the text or caption cut to 4,000 characters (with …), `replyToText` the replied-to text cut to 300, or null |
| tab → host | `telegram-state` | `signedIn`, `account: {id, username, firstName}` (the Telegram account, `username` null when it has none) when signed in, null when not. Sent on each change, never the same state twice in a row |
| host → tab | `state-request` | none: the tab answers with its `telegram-state`, or nothing while it's still opening (it sends one as soon as it knows) |
| host → tab | `post-to-chat` | `requestId`, `chatId`, `text` (1 to 4,096 characters, not blank), `replyToMessageId` (optional: a server message id in that group, 1 to 2^31-1, or null), `link` (optional: `{text, url}`, text up to 200 characters on one line, an http(s) url up to 2,048, or null), `files` (optional: up to 10 `{name, mimeType, blob}`, each up to 50 MB, 100 MB in all). Opens the group, then sends: the text as it is, its link as tappable text on the last line, then the files (the text as the first one's caption when it fits) |
| tab → host | `chat-posted` | `requestId`, `ok`, `messageId` (the server id of the message with the text: the text message, or the first file when the text is its caption; null when it doesn't show within 3 s), `reason`: null when `ok`, else `locked` (no account signed in and unlocked here, or not the one that may post), `no-chat` (an id the account doesn't have, or a group it left or was removed from), `not-group` (a private chat or a broadcast channel) or `failed` (Telegram refused it or the send failed) |

A basic group since upgraded is followed to its supergroup; a forum gets the post in its General topic.
