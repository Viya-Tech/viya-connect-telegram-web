import {POST_TO_CHAT_TEXT_MAX} from '@lib/embed/tasks/constants';
import type {PostToChatRequest} from '@lib/embed/types';

const isString = (value: unknown): value is string => typeof value === 'string';

/**
 * The host's `post-to-chat`, every field checked, or undefined. The bridge has checked its source, its id and that
 * it's the first delivery.
 */
export function parsePostToChat(data: any): PostToChatRequest | undefined {
  if(data?.type !== 'post-to-chat') return;
  const {requestId, chatId, text} = data;
  if(!isString(requestId) || !requestId || !isString(chatId) || !isString(text)) return;
  // * Telegram sends nothing for blank text
  if(!text.trim() || text.length > POST_TO_CHAT_TEXT_MAX) return;
  return {requestId, chatId, text};
}
