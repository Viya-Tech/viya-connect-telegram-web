import type {Chat} from '@layer';
import {BOT_API_CHANNEL_ID_MAX, BOT_API_CHANNEL_SHIFT} from '@lib/embed/tasks/constants';

/** A Bot API chat id, read: a user, a basic group or a supergroup/channel, with Web K's ids for it. */
export type BotApiChat = {kind: 'user' | 'chat' | 'channel', peerId: PeerId};

const BOT_API_ID = /^-?[1-9]\d*$/;

/** A chat's Bot API id, as the host stores it: `-100…` a supergroup (or channel), `-…` a basic group, a user's own id. */
export function toBotApiChatId(peerId: PeerId, isChannel: boolean): string {
  if(peerId > 0) return String(peerId);
  const chatId = -peerId;
  return String(-(isChannel ? BOT_API_CHANNEL_SHIFT + chatId : chatId));
}

/** What a Bot API chat id names, or undefined when it's no valid id (`toBotApiChatId` the other way). */
export function fromBotApiChatId(id: string): BotApiChat | undefined {
  if(!BOT_API_ID.test(id)) return;
  const value = Number(id);
  if(!Number.isSafeInteger(value)) return;
  if(value > 0) return {kind: 'user', peerId: value};
  if(value > -BOT_API_CHANNEL_SHIFT) return {kind: 'chat', peerId: value};

  const channelId = -value - BOT_API_CHANNEL_SHIFT;
  if(channelId < 1 || channelId > BOT_API_CHANNEL_ID_MAX) return;
  return {kind: 'channel', peerId: -channelId};
}

/** Whether `chat` is of the kind its Bot API id says: a channel id never finds a basic group, nor the other way. */
export function isChatOfKind(chat: Chat, kind: BotApiChat['kind']) {
  switch(kind) {
    case 'chat':
      return chat?._ === 'chat' || chat?._ === 'chatForbidden';
    case 'channel':
      return chat?._ === 'channel' || chat?._ === 'channelForbidden';
    default:
      return false;
  }
}

/** A group people write in: a basic group or a supergroup (a forum too), never a broadcast channel or its direct messages. */
export function isGroupChat(chat: Chat) {
  if(chat?._ === 'chat') return true;
  return chat?._ === 'channel' && !!chat.pFlags.megagroup && !chat.pFlags.monoforum;
}
