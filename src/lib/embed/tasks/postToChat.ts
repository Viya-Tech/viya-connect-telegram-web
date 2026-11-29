import {filter, firstValueFrom, fromEventPattern, map, Observable, of, ReplaySubject, take, timeout} from 'rxjs';
import type {Message} from '@layer';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import getChatMigratedTo from '@appManagers/utils/peers/getChatMigratedTo';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import type {AppManagers} from '@lib/managers';
import rootScope, {BroadcastEvents} from '@lib/rootScope';
import {fromBotApiChatId, isChatOfKind, isGroupChat} from '@lib/embed/tasks/chatIds';
import {POST_TO_CHAT_ID_WAIT_MS} from '@lib/embed/tasks/constants';
import type {ChatPosted, ChatPostedReason, PostToChatRequest} from '@lib/embed/types';

const refused = (reason: ChatPostedReason): ChatPosted => ({ok: false, messageId: null, reason});

/**
 * The group the host means, as this account has it: its peer, or why it can't be posted to. Only a group the
 * account is in (not one it left or was removed from); a basic group upgraded since is followed to its supergroup.
 */
async function groupOf(managers: AppManagers, chatId: string): Promise<PeerId | ChatPostedReason> {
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
  return isGroupChat(chat) ? peerId : 'not-group';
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
 * Sends the text as the account signed in to this tab, and gives back the sent message's server id, or null when it
 * doesn't show in a few seconds (Telegram reshaped the text, say). Rejects when the send fails.
 */
async function send(managers: AppManagers, peerId: PeerId, text: string): Promise<number | null> {
  const sentId = new ReplaySubject<number>(1);
  const watching = sentId$(peerId, text).subscribe(sentId);
  try {
    // * no threadId: a forum's message goes to its General topic
    await managers.appMessagesManager.sendText({peerId, text});
    return await firstValueFrom(sentId.pipe(timeout({first: POST_TO_CHAT_ID_WAIT_MS, with: () => of(null)})));
  } finally {
    watching.unsubscribe();
  }
}

/**
 * The host's `post-to-chat`: the person pressed Send to the group on a task update in the host app, and it goes to the
 * group as them. Telegram's own "Send to …?" confirm, which every Bleno post waits for, isn't shown here: the
 * person has already said Send in the host app, and this tab may be hidden (docked closed) with no one to answer it.
 */
export default async function postToChat(request: PostToChatRequest): Promise<ChatPosted> {
  const managers = bindManagersToSession(rootScope.managers);
  try {
    const group = await groupOf(managers, request.chatId);
    if(typeof group === 'string') return refused(group);
    const messageId = await send(managers, group, request.text);
    return {ok: true, messageId, reason: null};
  } catch(err) {
    return refused('failed');
  }
}
