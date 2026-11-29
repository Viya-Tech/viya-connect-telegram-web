import {filter, firstValueFrom, fromEventPattern, map, Observable, of, ReplaySubject, take, timeout} from 'rxjs';
import type {Message} from '@layer';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import getChatMigratedTo from '@appManagers/utils/peers/getChatMigratedTo';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import type {AppManagers} from '@lib/managers';
import rootScope, {BroadcastEvents} from '@lib/rootScope';
import {fromBotApiChatId, isChatOfKind, isGroupChat} from '@lib/embed/tasks/chatIds';
import {POST_TO_CHAT_ID_WAIT_MS} from '@lib/embed/tasks/constants';
import {openGroup} from '@lib/embed/tasks/openGroup';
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

/** The server id of the next message this tab sees sent to `peerId` with this text. */
function sentId$(peerId: PeerId, text: string): Observable<number> {
  const wanted = text.trim();
  return fromEventPattern<BroadcastEvents['message_sent']>(
    (handler) => rootScope.addEventListener('message_sent', handler),
    (handler) => rootScope.removeEventListener('message_sent', handler)
  ).pipe(
    filter(({message, tempMessage}) => message?.peerId === peerId &&
      [(message as Message.message).message, (tempMessage as Message.message)?.message].some((sent) => sent?.trim() === wanted)),
    map(({message}) => getServerMessageId(message.mid)),
    take(1)
  );
}

/**
 * Sends the text as the account signed in to this tab (a reply when `replyToMsgId` is set), and gives back the sent
 * message's server id, or null when it doesn't show in a few seconds (Telegram reshaped the text, say). Rejects when
 * the send fails.
 */
async function send(managers: AppManagers, peerId: PeerId, text: string, replyToMsgId?: number): Promise<number | null> {
  const sentId = new ReplaySubject<number>(1);
  const watching = sentId$(peerId, text).subscribe(sentId);
  try {
    // * no threadId: a forum's message goes to its General topic (or the replied-to message's topic)
    await managers.appMessagesManager.sendText({peerId, text, replyToMsgId});
    return await firstValueFrom(sentId.pipe(timeout({first: POST_TO_CHAT_ID_WAIT_MS, with: () => of(null)})));
  } finally {
    watching.unsubscribe();
  }
}

/**
 * The host's `post-to-chat`: the person pressed Send to the group on a task update in the host app, and it goes to the
 * group as them. Telegram's own "Send to …?" confirm, which every Bleno post waits for, isn't shown here: the
 * person has already said Send in the host app, and this tab may be hidden (docked closed) with no one to answer it.
 * Once every check has passed, the group opens in the tab, then the text is sent there.
 */
export default async function postToChat(request: PostToChatRequest): Promise<ChatPosted> {
  const managers = bindManagersToSession(rootScope.managers);
  try {
    const group = await groupOf(managers, request.chatId);
    if(typeof group === 'string') return refused(group);
    const replyToMsgId = await replyToMidOf(managers, group, request.replyToMessageId);
    // * the person sees it go out: the group opens in the tab (the host has made sure the tab is in sight)
    await openGroup(group.peerId, replyToMsgId);
    const messageId = await send(managers, group.peerId, request.text, replyToMsgId);
    return {ok: true, messageId, reason: null};
  } catch(err) {
    return refused('failed');
  }
}
