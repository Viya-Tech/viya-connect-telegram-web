import getChatMigratedTo from '@appManagers/utils/peers/getChatMigratedTo';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import type {AppManagers} from '@lib/managers';
import rootScope from '@lib/rootScope';
import {fromBotApiChatId, isChatOfKind, isGroupChat} from '@lib/embed/tasks/chatIds';
import {POST_CAPTION_MAX} from '@lib/embed/tasks/constants';
import {openGroup} from '@lib/embed/tasks/openGroup';
import {canLinkUrl, composePostText, planPost, type PostText} from '@lib/embed/tasks/postContent';
import {isUrlRefusal, type PostTarget, sendFilePart, sendTextPart} from '@lib/embed/tasks/sendPost';
import type {ChatPosted, ChatPostedReason, PostToChatRequest} from '@lib/embed/types';

const refused = (reason: ChatPostedReason): ChatPosted => ({ok: false, messageId: null, reason});

/** A group the account can post to: its peer, whether it's a supergroup, and whether the host's id was its old one. */
type Group = {peerId: PeerId, isChannel: boolean, migrated: boolean};

/**
 * The group the host means, as this account has it, or why it can't be posted to. Only a group the account is in
 * (not one it left or was removed from); a basic group upgraded since is followed to its supergroup.
 */
async function groupOf(managers: AppManagers, chatId: string): Promise<Group | ChatPostedReason> {
  const named = fromBotApiChatId(chatId);
  if(!named) return 'no-chat';
  if(named.kind === 'user') return 'not-group';

  let peerId = named.peerId;
  let chat = await managers.appChatsManager.getChat(peerId.toChatId());
  if(!isChatOfKind(chat, named.kind)) return 'no-chat';

  const migratedTo = getChatMigratedTo(chat);
  if(migratedTo) {
    peerId = migratedTo;
    chat = await managers.appChatsManager.getChat(peerId.toChatId());
  }

  if(!(await managers.appChatsManager.isInChat(peerId.toChatId()))) return 'no-chat';
  if(!isGroupChat(chat)) return 'not-group';
  return {peerId, isChannel: chat._ === 'channel', migrated: !!migratedTo};
}

/**
 * The local id of the message to reply to, from its server id in the group. None for a group upgraded since: the
 * host's id is of a message in the old group, which the supergroup doesn't have.
 */
async function replyToMidOf(managers: AppManagers, group: Group, replyToMessageId: number | null) {
  if(!replyToMessageId || group.migrated) return undefined;
  return managers.appMessagesIdsManager.generateMessageId(replyToMessageId, group.isChannel ? group.peerId.toChatId() : undefined);
}

/**
 * Sends one part with its link tappable when Telegram can take the url, and once more with the link as plain text
 * when it refuses it (a localhost url in development, say).
 */
async function withLinkFallback<T>(request: PostToChatRequest, send: (text: PostText) => Promise<T>): Promise<T> {
  const {text, link} = request;
  const linkable = !!link && canLinkUrl(link.url);
  try {
    return await send(composePostText(text, link, linkable));
  } catch(err) {
    if(!linkable || !isUrlRefusal(err)) throw err;
    return await send(composePostText(text, link, false));
  }
}

/** The caption limit of this account (more with Premium), or Telegram's usual one when it can't be read. */
function captionMaxOf(managers: AppManagers) {
  return Promise.resolve(managers.apiManager.getLimit('caption')).then((max) => max || POST_CAPTION_MAX, () => POST_CAPTION_MAX);
}

/**
 * The text (with its link), then the files in order: the text as the first file's caption when it fits, else as a
 * message of its own before them. Only the first part answers `replyToMsgId`. Gives back the server id of the
 * message that carries the text. A failure stops it there: what went out stays, nothing is sent again.
 */
async function sendPost(target: PostTarget, request: PostToChatRequest): Promise<number | null> {
  const {files} = request;
  // * planned on the longer, plain form of the link, which a refused url falls back to
  const plan = planPost(composePostText(request.text, request.link, false).text.length, files.length, await captionMaxOf(target.managers));
  if(plan === 'text') return withLinkFallback(request, (text) => sendTextPart(target, text));

  const rest: PostTarget = {...target, replyToMsgId: undefined};
  const messageId = plan === 'caption' ?
    await withLinkFallback(request, (caption) => sendFilePart(target, files[0], caption)) :
    await withLinkFallback(request, (text) => sendTextPart(target, text));
  for(const file of files.slice(plan === 'caption' ? 1 : 0)) {
    await sendFilePart(rest, file);
  }

  return messageId;
}

/**
 * The host's `post-to-chat`: the person pressed Send to the group on a task update in the host app, and it goes to the
 * group as them. Telegram's own "Send to …?" confirm, which every Bleno post waits for, isn't shown here: the
 * person has already said Send in the host app, and this tab may be hidden (docked closed) with no one to answer it.
 * Only as `accountId`, the account posting was let for. Once every check has passed, the group opens in the tab,
 * then the post (text, link, files) is sent there.
 */
export default async function postToChat(request: PostToChatRequest, accountId: string): Promise<ChatPosted> {
  // * posting was let for `accountId`: another account here now waits for its own check
  if(String(rootScope.myId) !== accountId) return refused('locked');
  const managers = bindManagersToSession(rootScope.managers);
  try {
    const group = await groupOf(managers, request.chatId);
    if(typeof group === 'string') return refused(group);
    const replyToMsgId = await replyToMidOf(managers, group, request.replyToMessageId);
    // * the person sees it go out: the group opens in the tab (the host has made sure the tab is in sight)
    await openGroup(group.peerId, replyToMsgId);
    const messageId = await sendPost({managers, peerId: group.peerId, replyToMsgId}, request);
    return {ok: true, messageId, reason: null};
  } catch(err) {
    return refused('failed');
  }
}
