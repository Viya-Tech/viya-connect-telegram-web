/** "Add to a task": the message's text cut to 4,000 characters, the one it replies to to 300. */
export const TASK_TEXT_MAX = 4000;
export const TASK_REPLY_TEXT_MAX = 300;

/** What the host may ask the tab to post into a group: 1 to 4,096 characters (one Telegram message). */
export const POST_TO_CHAT_TEXT_MAX = 4096;

/**
 * Bot API chat ids: a basic group is `-chatId`, a supergroup `-(10^12 + channelId)` ("-100" and the channel's id),
 * a channel's id at most 997852516352 (Bot API's MIN_CHANNEL_ID, -1997852516352).
 */
export const BOT_API_CHANNEL_SHIFT = 1_000_000_000_000;
export const BOT_API_CHANNEL_ID_MAX = 997_852_516_352;

/** The Web Lock a tab holds for each `post-to-chat` it answers, so one tab of the browser answers it. */
export const POST_TO_CHAT_LOCK_PREFIX = 'embed-post-to-chat:';
/** Held this long after the answer: the channel's copy reaches the other tabs within it. */
export const POST_TO_CHAT_LOCK_HOLD_MS = 60_000;
/** A locked tab answers "locked" only after this, so a signed-in tab of the same browser gets to answer first. */
export const POST_TO_CHAT_LOCKED_DELAY_MS = 500;
/** After the send, how long to wait for the sent message's server id before answering without it. */
export const POST_TO_CHAT_ID_WAIT_MS = 3000;
/** How long a post waits for its group to open in the tab before it goes anyway (the opening is only to see it). */
export const POST_TO_CHAT_OPEN_WAIT_MS = 1500;
