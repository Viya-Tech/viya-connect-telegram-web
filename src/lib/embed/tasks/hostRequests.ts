import {
  MESSAGE_ID_MAX, POST_FILE_MAX_BYTES, POST_FILES_MAX, POST_FILES_TOTAL_MAX_BYTES, POST_LINK_TEXT_MAX, POST_LINK_URL_MAX,
  POST_TO_CHAT_TEXT_MAX
} from '@lib/embed/tasks/constants';
import type {PostFile, PostLink, PostToChatRequest} from '@lib/embed/types';

/** What the host asks of the tab, besides its `session`. */
export type HostRequest =
  | {type: 'post-to-chat', request: PostToChatRequest}
  | {type: 'state-request'};

const isString = (value: unknown): value is string => typeof value === 'string';

/** A link: null when there's none; undefined when it's malformed (blank or multi-line text, no http(s) url, too long). */
function readLink(value: any): PostLink | null | undefined {
  if(value === undefined || value === null) return null;
  const {text, url} = value;
  if(!isString(text) || !isString(url)) return;
  if(!text.trim() || text.length > POST_LINK_TEXT_MAX || /[\r\n]/.test(text) || url.length > POST_LINK_URL_MAX) return;
  try {
    const {protocol} = new URL(url);
    if(protocol !== 'http:' && protocol !== 'https:') return;
  } catch(err) {
    return;
  }

  return {text: text.trim(), url};
}

/** The files: none when there are none; undefined when one is malformed or there are too many, or too much. */
function readFiles(value: any): PostFile[] | undefined {
  if(value === undefined || value === null) return [];
  if(!Array.isArray(value) || value.length > POST_FILES_MAX) return;
  const files: PostFile[] = [];
  let total = 0;
  for(const file of value) {
    const {name, mimeType, blob} = file ?? {};
    if(!isString(name) || !name || !isString(mimeType) || !(blob instanceof Blob)) return;
    if(blob.size > POST_FILE_MAX_BYTES || (total += blob.size) > POST_FILES_TOTAL_MAX_BYTES) return;
    files.push({name, mimeType, blob});
  }

  return files;
}

/** A server message id (1 to 2^31-1), or null when there's none; undefined when it's no valid id. */
function readMessageId(value: unknown): number | null | undefined {
  if(value === undefined || value === null) return null;
  return Number.isInteger(value) && (value as number) > 0 && (value as number) <= MESSAGE_ID_MAX ? value as number : undefined;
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
  const link = readLink(data.link);
  const files = readFiles(data.files);
  if(replyToMessageId === undefined || link === undefined || !files) return;
  return {requestId, chatId, text, replyToMessageId, link, files};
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
