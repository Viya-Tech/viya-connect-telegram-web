import type {MessageEntity} from '@layer';
import {POST_PHOTO_TYPES, POST_VOICE_TYPES} from '@lib/embed/tasks/constants';
import type {PostLink} from '@lib/embed/types';

/** A post's text as sent: the host's text as it is, and only the entities the tab made. */
export type PostText = {text: string, entities: MessageEntity[]};

/** How a file goes: a photo, a voice note, an audio file, or a document. */
export type PostFileKind = 'photo' | 'voice' | 'audio' | 'document';

/**
 * How a post goes: its text alone; the text as the first file's caption, the files after it; or the text first, then
 * the files with no caption (a text longer than a caption may be).
 */
export type PostPlan = 'text' | 'caption' | 'text-then-files';

/**
 * The host's text, then its link on a line of its own. `asTextUrl`: the link's text is tappable and opens the url
 * (an entity over it, its offsets in UTF-16 code units as Telegram counts them); else it's `<text> <url>`.
 */
export function composePostText(text: string, link: PostLink | null, asTextUrl: boolean): PostText {
  const body = text.trim();
  if(!link) return {text: body, entities: []};
  if(!asTextUrl) return {text: `${body}\n${link.text} ${link.url}`, entities: []};

  const offset = body.length + 1;
  return {
    text: `${body}\n${link.text}`,
    entities: [{_: 'messageEntityTextUrl', offset, length: link.text.length, url: link.url}]
  };
}

/**
 * Whether Telegram can take the url behind a link's text: not one on this computer or the local network (localhost,
 * a bare name, an IP address), which it refuses. Those go as plain text from the start.
 */
export function canLinkUrl(url: string) {
  let hostname: string;
  try {
    hostname = new URL(url).hostname;
  } catch(err) {
    return false;
  }

  if(!hostname.includes('.') || hostname.endsWith('.localhost') || hostname.endsWith('.local')) return false;
  // * an IPv4 address, or an IPv6 one (in brackets)
  return !/^[\d.]+$/.test(hostname) && !hostname.startsWith('[');
}

/** The file's media type, without its parameters ("audio/ogg; codecs=opus" is "audio/ogg"). */
const baseType = (mimeType: string) => mimeType.split(';')[0].trim().toLowerCase();

export function postFileKind(mimeType: string): PostFileKind {
  const type = baseType(mimeType);
  if(POST_PHOTO_TYPES.has(type)) return 'photo';
  if(POST_VOICE_TYPES.has(type)) return 'voice';
  if(type.startsWith('audio/')) return 'audio';
  return 'document';
}

/** Text alone with no files; with files, the text as the first one's caption when it fits, else text then files. */
export function planPost(textLength: number, fileCount: number, captionMax: number): PostPlan {
  if(!fileCount) return 'text';
  return textLength <= captionMax ? 'caption' : 'text-then-files';
}
