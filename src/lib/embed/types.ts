/** Who the host app says is signed in, and the key that unlocks this browser's Telegram tab for them. */
export type HostSession = {
  state: 'signed_in',
  userId: string,
  /** The Telegram account linked to them in the host app, null when none is. */
  telegramId: string | null,
  /** null when the host app could not get it: the tab stays locked. */
  tabKey: string | null,
  /** The host's access token, for Bleno's sheet. Memory only, replaced on every refresh. */
  accessToken: string | null
} | {
  state: 'signed_out'
};

/** What the Telegram tab tells the host app. */
export type HostOutgoing = {
  type: 'ready'
} | {
  /** Telegram ended this tab's session (a log out here, or "terminate sessions" on the phone). */
  type: 'signed-out'
} | {
  /** Signed in to a Telegram account nobody linked yet: the host app offers to link it with this proof. */
  type: 'link-offer',
  initData: string,
  telegram: {id: string, username: string | null, firstName: string}
} | {
  /** Signed in to a Telegram account other than the linked one. */
  type: 'wrong-account'
} | {
  /** Opening the saved session stopped at `step` (it took too long): the tab shows Try again and Reset. */
  type: 'stuck',
  step: string
} | {
  /** "Add to a task" on a group's message: the host shows its picker of the linked site's open tasks. */
  type: 'task-update',
  chat: TaskChat,
  message: TaskMessage
} | ({
  /**
   * Whether a Telegram account is signed in and unlocked here, so the tab can post as it: sent when that changes,
   * and as the answer to the host's `state-request`.
   */
  type: 'telegram-state'
} & TelegramState) | ({
  /** The answer to the host's `post-to-chat`. */
  type: 'chat-posted',
  requestId: string
} & ChatPosted);

/** A group, by its Bot API id (`-100…` a supergroup, `-…` a basic group), as the host stores it. */
export type TaskChat = {id: string, title: string};

/** A group's message, for a task's updates. */
export type TaskMessage = {
  /** The server's message id (Bot API `message_id`). */
  id: number,
  /** Who wrote it, '' when unknown. */
  sender: string,
  senderUsername: string | null,
  /** Unix seconds. */
  date: number,
  /** The text or the caption, cut to 4,000 characters. */
  text: string,
  /** The text of the message it replies to, cut to 300 characters; null when it replies to none, or it's unknown. */
  replyToText: string | null
};

/** The Telegram account signed in to this tab. */
export type TelegramAccount = {id: string, username: string | null, firstName: string};

export type TelegramState =
  | {signedIn: true, account: TelegramAccount}
  | {signedIn: false, account: null};

/** A link the post ends with: `text` shown, tappable, opening `url` (http or https). */
export type PostLink = {text: string, url: string};

/** A file the post carries, sent in the order given. */
export type PostFile = {name: string, mimeType: string, blob: Blob};

/**
 * The host asks to post `text` into the group `chatId` as the Telegram account signed in to this tab, as a reply to
 * the message `replyToMessageId` (a server id in that group) when it's set, ending with `link` and followed by
 * `files` when there are any.
 */
export type PostToChatRequest = {
  requestId: string,
  chatId: string,
  text: string,
  replyToMessageId: number | null,
  link: PostLink | null,
  files: PostFile[]
};

export type ChatPostedReason = 'locked' | 'no-chat' | 'not-group' | 'failed';

/** How a `post-to-chat` went: the sent message's server id when known. */
export type ChatPosted =
  | {ok: true, messageId: number | null, reason: null}
  | {ok: false, messageId: null, reason: ChatPostedReason};
