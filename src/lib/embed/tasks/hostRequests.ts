import {POST_TO_CHAT_TEXT_MAX} from '@lib/embed/tasks/constants';
import type {PostToChatRequest} from '@lib/embed/types';

/** What the host asks of the tab, besides its `session`. */
export type HostRequest =
  | {type: 'post-to-chat', request: PostToChatRequest}
  | {type: 'state-request'};

const isString = (value: unknown): value is string => typeof value === 'string';

/** A server message id, or null when there's none; undefined when it's no valid id. */
function readMessageId(value: unknown): number | null | undefined {
  if(value === undefined || value === null) return null;
  return Number.isSafeInteger(value) && (value as number) > 0 ? value as number : undefined;
}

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
  const replyToMessageId = readMessageId(data.replyToMessageId);
  if(replyToMessageId === undefined) return;
  return {requestId, chatId, text, replyToMessageId};
}

/** One of the host's requests, well-formed, or undefined. */
export function parseHostRequest(data: any): HostRequest | undefined {
  switch(data?.type) {
    case 'state-request':
      return {type: 'state-request'};
    case 'post-to-chat': {
      const request = parsePostToChat(data);
      return request && {type: 'post-to-chat', request};
    }
  }
}
