import {describe, expect, it, vi} from 'vitest';
import type {Chat} from '@layer';
import clipText from '@lib/embed/clipText';
import {fromBotApiChatId, isChatOfKind, isGroupChat, toBotApiChatId} from '@lib/embed/tasks/chatIds';
import {
  POST_FILE_MAX_BYTES, POST_FILES_MAX, POST_FILES_TOTAL_MAX_BYTES, POST_LINK_TEXT_MAX, POST_LINK_URL_MAX,
  POST_TO_CHAT_TEXT_MAX
} from '@lib/embed/tasks/constants';
import {canLinkUrl, composePostText, planPost, postFileKind} from '@lib/embed/tasks/postContent';
import {isOnServer} from '@lib/embed/tasks/taskMessage';
import {isFromHostWindow} from '@lib/embed/hostWindow';
import {canPostAs, stillOpensTab} from '@lib/embed/sessionRules';
import type {HostSession} from '@lib/embed/types';
import {parseHostRequest, parsePostToChat} from '@lib/embed/tasks/hostRequests';
import {needsOpening} from '@lib/embed/tasks/openGroup';
import {ChatType} from '@components/chat/chatType';
import {createTelegramStateReporter, isSameTelegramState, SIGNED_OUT} from '@lib/embed/telegramState';
import type {TelegramState} from '@lib/embed/types';

describe('Embedded tab: Bot API chat ids', () => {
  it('names a supergroup "-100" and its channel id, a basic group "-" and its id', () => {
    expect(toBotApiChatId(-1234567890, true)).toBe('-1001234567890');
    expect(toBotApiChatId(-123456789, false)).toBe('-123456789');
    expect(toBotApiChatId(777000, false)).toBe('777000');
    // * a channel id shorter than ten digits, as the Bot API has it: -(10^12 + id)
    expect(toBotApiChatId(-12345, true)).toBe('-1000000012345');
  });

  it('reads them back', () => {
    expect(fromBotApiChatId('-1001234567890')).toEqual({kind: 'channel', peerId: -1234567890});
    expect(fromBotApiChatId('-1000000012345')).toEqual({kind: 'channel', peerId: -12345});
    expect(fromBotApiChatId('-123456789')).toEqual({kind: 'chat', peerId: -123456789});
    expect(fromBotApiChatId('-999999999999')).toEqual({kind: 'chat', peerId: -999999999999});
    expect(fromBotApiChatId('777000')).toEqual({kind: 'user', peerId: 777000});
  });

  it('goes both ways', () => {
    for(const [peerId, isChannel] of [[-1, false], [-1, true], [-2147483647, true], [-987654321, false], [-997852516352, true]] as const) {
      const named = fromBotApiChatId(toBotApiChatId(peerId, isChannel));
      expect(named).toEqual({kind: isChannel ? 'channel' : 'chat', peerId});
    }
  });

  it('refuses what is no chat id', () => {
    for(const id of ['', '-', '-0', '0', '-0123', 'abc', '-100abc', ' -1001234567890', '-1001234567890 ', '1e5', '-1.5',
      '-1000000000000', '-1997852516353', '-99999999999999999999']) {
      expect(fromBotApiChatId(id), id).toBe(undefined);
    }
  });
});

describe('Embedded tab: which chats are groups', () => {
  const chat = {_: 'chat', id: 1, pFlags: {}} as Chat;
  const supergroup = {_: 'channel', id: 2, pFlags: {megagroup: true}} as Chat;
  const forum = {_: 'channel', id: 3, pFlags: {megagroup: true, forum: true}} as Chat;
  const broadcast = {_: 'channel', id: 4, pFlags: {broadcast: true}} as Chat;
  const directMessages = {_: 'channel', id: 5, pFlags: {megagroup: true, monoforum: true}} as unknown as Chat;
  const kicked = {_: 'channelForbidden', id: 6, pFlags: {megagroup: true}} as unknown as Chat;

  it('takes basic groups, supergroups and forums only', () => {
    expect(isGroupChat(chat)).toBe(true);
    expect(isGroupChat(supergroup)).toBe(true);
    expect(isGroupChat(forum)).toBe(true);
    expect(isGroupChat(broadcast)).toBe(false);
    expect(isGroupChat(directMessages)).toBe(false);
    expect(isGroupChat(kicked)).toBe(false);
    expect(isGroupChat(undefined)).toBe(false);
  });

  it('matches a chat with the kind its id names', () => {
    expect(isChatOfKind(chat, 'chat')).toBe(true);
    expect(isChatOfKind(chat, 'channel')).toBe(false);
    expect(isChatOfKind(supergroup, 'channel')).toBe(true);
    expect(isChatOfKind(kicked, 'channel')).toBe(true);
    expect(isChatOfKind(supergroup, 'chat')).toBe(false);
    expect(isChatOfKind(undefined, 'chat')).toBe(false);
    expect(isChatOfKind(chat, 'user')).toBe(false);
  });
});

describe('Embedded tab: the host\'s post-to-chat', () => {
  const request = {source: 'host', id: 'm1', type: 'post-to-chat', requestId: 'r1', chatId: '-1001234567890', text: 'Slab poured'};

  it('keeps a well-formed request, and only its fields', () => {
    expect(parsePostToChat(request)).toEqual({
      requestId: 'r1', chatId: '-1001234567890', text: 'Slab poured', replyToMessageId: null, link: null, files: []
    });
    expect(parsePostToChat({...request, text: 'x'.repeat(POST_TO_CHAT_TEXT_MAX)})?.text.length).toBe(POST_TO_CHAT_TEXT_MAX);
  });

  it('drops one with a field missing or of the wrong type', () => {
    expect(parsePostToChat(undefined)).toBe(undefined);
    expect(parsePostToChat({...request, type: 'session'})).toBe(undefined);
    expect(parsePostToChat({...request, requestId: undefined})).toBe(undefined);
    expect(parsePostToChat({...request, requestId: ''})).toBe(undefined);
    expect(parsePostToChat({...request, requestId: 7})).toBe(undefined);
    expect(parsePostToChat({...request, chatId: -1001234567890})).toBe(undefined);
    expect(parsePostToChat({...request, text: undefined})).toBe(undefined);
    expect(parsePostToChat({...request, text: ['Slab poured']})).toBe(undefined);
  });

  it('takes a reply to a server message id, or none', () => {
    expect(parsePostToChat({...request, replyToMessageId: 42})?.replyToMessageId).toBe(42);
    expect(parsePostToChat({...request, replyToMessageId: null})?.replyToMessageId).toBe(null);
    expect(parsePostToChat({...request, replyToMessageId: undefined})?.replyToMessageId).toBe(null);
  });

  it('drops one whose reply id is no message id', () => {
    expect(parsePostToChat({...request, replyToMessageId: 2 ** 31 - 1})?.replyToMessageId).toBe(2 ** 31 - 1);
    for(const replyToMessageId of [0, -5, 1.5, '42', 2 ** 31, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, {}]) {
      expect(parsePostToChat({...request, replyToMessageId}), String(replyToMessageId)).toBe(undefined);
    }
  });

  it('drops blank text and text longer than one message', () => {
    expect(parsePostToChat({...request, text: ''})).toBe(undefined);
    expect(parsePostToChat({...request, text: ' \n '})).toBe(undefined);
    expect(parsePostToChat({...request, text: 'x'.repeat(POST_TO_CHAT_TEXT_MAX + 1)})).toBe(undefined);
  });
});

describe('Embedded tab: clipped text', () => {
  it('leaves short text alone', () => {
    expect(clipText('', 5)).toBe('');
    expect(clipText('hello', 5)).toBe('hello');
  });

  it('cuts long text to the limit, the last character an ellipsis', () => {
    expect(clipText('hello world', 5)).toBe('hell…');
    expect(clipText('x'.repeat(4001), 4000)).toHaveLength(4000);
    expect(clipText('x'.repeat(4001), 4000).endsWith('…')).toBe(true);
  });

  it('never splits an emoji in two', () => {
    // * 'ab' and a two-unit emoji: cutting at 4 would keep the emoji's first half
    expect(clipText('ab😀cd', 4)).toBe('ab…');
    expect(clipText('abc😀d', 4)).toBe('abc…');
  });
});

describe('Embedded tab: the host\'s requests', () => {
  it('tells a state request from a post, and drops the rest', () => {
    expect(parseHostRequest({source: 'host', id: 'm2', type: 'state-request'})).toEqual({type: 'state-request'});
    expect(parseHostRequest({type: 'post-to-chat', requestId: 'r', chatId: '-1', text: 'hi'})).toEqual({
      type: 'post-to-chat',
      request: {requestId: 'r', chatId: '-1', text: 'hi', replyToMessageId: null, link: null, files: []}
    });
    expect(parseHostRequest({type: 'post-to-chat', requestId: 'r', chatId: '-1', text: ''})).toBe(undefined);
    expect(parseHostRequest({type: 'session'})).toBe(undefined);
    expect(parseHostRequest(undefined)).toBe(undefined);
  });
});

describe('Embedded tab: the Telegram state the host is told', () => {
  const signedIn = (username: string | null = 'site_lead'): TelegramState => ({
    signedIn: true,
    account: {id: '42', username, firstName: 'Anu'}
  });

  it('compares states by what they say', () => {
    expect(isSameTelegramState(signedIn(), signedIn())).toBe(true);
    expect(isSameTelegramState(signedIn(), signedIn(null))).toBe(false);
    expect(isSameTelegramState(signedIn(), SIGNED_OUT)).toBe(false);
    expect(isSameTelegramState(SIGNED_OUT, {signedIn: false, account: null})).toBe(true);
    expect(isSameTelegramState(SIGNED_OUT, undefined)).toBe(false);
  });

  it('never sends the same state twice in a row', () => {
    const send = vi.fn();
    const reporter = createTelegramStateReporter(send);
    reporter.set(SIGNED_OUT);
    reporter.set({signedIn: false, account: null});
    reporter.set(signedIn());
    reporter.set(signedIn());
    reporter.set(SIGNED_OUT);
    expect(send.mock.calls.map(([state]) => state.signedIn)).toEqual([false, true, false]);
  });

  it('answers a request with the state now, and says nothing before it knows', () => {
    const send = vi.fn();
    const reporter = createTelegramStateReporter(send);
    reporter.answer();
    expect(send).not.toHaveBeenCalled();
    reporter.set(signedIn());
    reporter.answer();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith(signedIn());
    // * an answer counts as told: the same state set again isn't sent
    reporter.set(signedIn());
    expect(send).toHaveBeenCalledTimes(2);
  });
});

describe('Embedded tab: opening the group a post goes to', () => {
  const group = -1234567890;

  it('opens it when the tab shows another chat, a topic, a search or nothing', () => {
    expect(needsOpening(undefined, group)).toBe(true);
    expect(needsOpening({peerId: 0}, group)).toBe(true);
    expect(needsOpening({peerId: -42, type: ChatType.Chat}, group)).toBe(true);
    expect(needsOpening({peerId: group, threadId: 7, type: ChatType.Chat}, group)).toBe(true);
    expect(needsOpening({peerId: group, type: ChatType.Search}, group)).toBe(true);
    expect(needsOpening({peerId: group, type: ChatType.Scheduled}, group)).toBe(true);
  });

  it('leaves it be when the group is open already', () => {
    expect(needsOpening({peerId: group, type: ChatType.Chat}, group)).toBe(false);
    expect(needsOpening({peerId: group}, group)).toBe(false);
  });

  it('moves to the replied-to message even in the open group', () => {
    expect(needsOpening({peerId: group, type: ChatType.Chat}, group, 4294967300)).toBe(true);
  });
});

describe('Embedded tab: a post\'s link and files', () => {
  const request = {type: 'post-to-chat', requestId: 'r1', chatId: '-1001234567890', text: 'Slab poured'};
  const link = {text: '— T-122 Confirm the cement delivery', url: 'https://viya.example/tasks/122'};
  // * a Blob that says it's this big, without the bytes
  const sized = (size: number) => {
    const blob = new Blob(['x']);
    Object.defineProperty(blob, 'size', {value: size});
    return blob;
  };
  const file = (size = 10, mimeType = 'image/jpeg') => ({name: 'site.jpg', mimeType, blob: sized(size)});

  it('takes a link, its text trimmed', () => {
    expect(parsePostToChat({...request, link})?.link).toEqual(link);
    expect(parsePostToChat({...request, link: {...link, text: '  T-1  '}})?.link.text).toBe('T-1');
    expect(parsePostToChat({...request, link: {...link, url: 'http://localhost:5173/tasks/1'}})?.link.url).toBe('http://localhost:5173/tasks/1');
    expect(parsePostToChat({...request, link: null})?.link).toBe(null);
  });

  it('drops one whose link is malformed', () => {
    for(const bad of [
      'https://viya.example', {text: 'T-1'}, {url: link.url}, {...link, text: 7}, {...link, url: 7}, {...link, text: ' '},
      {...link, text: 'two\nlines'}, {...link, text: 'x'.repeat(POST_LINK_TEXT_MAX + 1)},
      {...link, url: 'https://viya.example/' + 'x'.repeat(POST_LINK_URL_MAX)}, {...link, url: 'javascript:alert(1)'},
      {...link, url: 'ftp://viya.example/a'}, {...link, url: 'viya.example/tasks'}
    ]) {
      expect(parsePostToChat({...request, link: bad}), JSON.stringify(bad)).toBe(undefined);
    }
    expect(parsePostToChat({...request, link: {...link, text: 'x'.repeat(POST_LINK_TEXT_MAX)}})).toBeTruthy();
  });

  it('takes up to ten files within the limits, in order', () => {
    const files = [file(1), {name: 'note.ogg', mimeType: 'audio/ogg', blob: sized(2)}];
    expect(parsePostToChat({...request, files})?.files).toEqual(files);
    expect(parsePostToChat({...request, files: []})?.files).toEqual([]);
    expect(parsePostToChat({...request, files: null})?.files).toEqual([]);
    expect(parsePostToChat({...request, files: Array.from({length: POST_FILES_MAX}, () => file())})?.files).toHaveLength(POST_FILES_MAX);
    expect(parsePostToChat({...request, files: [file(POST_FILE_MAX_BYTES), file(POST_FILE_MAX_BYTES)]})).toBeTruthy();
  });

  it('drops one whose files are malformed, too many or too big', () => {
    for(const files of [
      'site.jpg', {0: file()}, [null], [{...file(), name: ''}], [{...file(), name: 7}], [{...file(), mimeType: undefined}],
      [{...file(), blob: 'bytes'}], [{...file(), blob: new ArrayBuffer(4)}],
      Array.from({length: POST_FILES_MAX + 1}, () => file()),
      [file(POST_FILE_MAX_BYTES + 1)],
      [file(POST_FILE_MAX_BYTES), file(POST_FILE_MAX_BYTES), file(1)],
      [file(POST_FILES_TOTAL_MAX_BYTES / 2), file(POST_FILES_TOTAL_MAX_BYTES / 2 + 1)]
    ]) {
      expect(parsePostToChat({...request, files})).toBe(undefined);
    }
  });
});

describe('Embedded tab: how a post goes out', () => {
  const link = {text: '— T-122 Cement', url: 'https://viya.example/tasks/122'};

  it('sends the host\'s text as it is, its link as tappable text on the last line', () => {
    expect(composePostText('  Slab **poured**  ', null, true)).toEqual({text: 'Slab **poured**', entities: []});
    expect(composePostText('Slab poured', link, true)).toEqual({
      text: 'Slab poured\n— T-122 Cement',
      entities: [{_: 'messageEntityTextUrl', offset: 12, length: 14, url: link.url}]
    });
  });

  it('counts the link\'s place in UTF-16 code units, as Telegram does', () => {
    const {text, entities: [entity]} = composePostText('Done 👍', {text: '📋 T-1', url: link.url}, true);
    expect(entity).toMatchObject({offset: 8, length: 6});
    expect(text.slice(entity.offset, entity.offset + entity.length)).toBe('📋 T-1');
  });

  it('never makes a text longer than one message: the host\'s text gives way, the link keeps its line', () => {
    for(const asTextUrl of [true, false]) {
      const {text, entities} = composePostText('x'.repeat(POST_TO_CHAT_TEXT_MAX), link, asTextUrl);
      expect(text).toHaveLength(POST_TO_CHAT_TEXT_MAX);
      expect(text.endsWith(asTextUrl ? `…\n${link.text}` : `…\n${link.text} ${link.url}`)).toBe(true);
      if(asTextUrl) expect(text.slice(entities[0].offset)).toBe(link.text);
    }
    expect(composePostText('x'.repeat(POST_TO_CHAT_TEXT_MAX), null, true).text).toHaveLength(POST_TO_CHAT_TEXT_MAX);
    expect(composePostText('short', link, true, 20).text).toBe('short\n— T-122 Cement');
  });

  it('puts the url beside the text when it can\'t be a link', () => {
    expect(composePostText('Slab poured', link, false)).toEqual({text: `Slab poured\n— T-122 Cement ${link.url}`, entities: []});
  });

  it('links only urls Telegram takes', () => {
    expect(canLinkUrl('https://viya.example/tasks/1')).toBe(true);
    expect(canLinkUrl('http://app.viya.co.in')).toBe(true);
    for(const url of ['http://localhost:5173/t/1', 'http://viya.localhost/t', 'http://192.168.1.4:5173/', 'http://[::1]/',
      'http://intranet/t', 'http://printer.local/', 'not a url']) {
      expect(canLinkUrl(url), url).toBe(false);
    }
  });

  it('sends images as photos, Ogg voice notes as voice, other audio as audio, the rest as documents', () => {
    expect(['image/jpeg', 'image/png', 'image/webp', 'IMAGE/JPEG'].map(postFileKind)).toEqual(Array(4).fill('photo'));
    // * Telegram takes no GIF as a photo
    expect(postFileKind('image/gif')).toBe('document');
    expect(postFileKind('audio/ogg')).toBe('voice');
    expect(postFileKind('audio/ogg; codecs=opus')).toBe('voice');
    expect(postFileKind('audio/webm')).toBe('audio');
    expect(postFileKind('audio/mpeg')).toBe('audio');
    for(const type of ['application/pdf', 'video/mp4', 'image/heic', 'image/svg+xml', '']) {
      expect(postFileKind(type), type).toBe('document');
    }
  });

  it('puts the text on the first file when it fits a caption, else before the files', () => {
    expect(planPost(5000, 0, 1024)).toBe('text');
    expect(planPost(10, 0, 1024)).toBe('text');
    expect(planPost(1024, 3, 1024)).toBe('caption');
    expect(planPost(1025, 1, 1024)).toBe('text-then-files');
    expect(planPost(3000, 1, 4096)).toBe('caption');
  });
});

describe('Embedded tab: who may ask the tab to act', () => {
  const host = {name: 'host'};
  const sheet = {name: 'bleno sheet'};
  const origins = new Set(['https://viya.example']);

  it('takes requests only from the host\'s own window, at a trusted origin', () => {
    expect(isFromHostWindow({source: host, origin: 'https://viya.example'}, [host], origins)).toBe(true);
    // * another page of the same origin (Bleno's sheet framed in the tab) is not the host
    expect(isFromHostWindow({source: sheet, origin: 'https://viya.example'}, [host], origins)).toBe(false);
    expect(isFromHostWindow({source: host, origin: 'https://evil.example'}, [host], origins)).toBe(false);
    expect(isFromHostWindow({source: null, origin: 'https://viya.example'}, [host], origins)).toBe(false);
    expect(isFromHostWindow({source: host, origin: 'https://viya.example'}, [], origins)).toBe(false);
  });
});

describe('Embedded tab: whose account may post', () => {
  const session = (telegramId: string | null, userId = 'u1', tabKey = 'k1'): HostSession =>
    ({state: 'signed_in', userId, telegramId, tabKey, accessToken: null});

  it('keeps the tab open for the same person and key only', () => {
    expect(stillOpensTab(session(null), 'u1', 'k1')).toBe(true);
    expect(stillOpensTab(session(null, 'u1', null), 'u1', 'k1')).toBe(true);
    expect(stillOpensTab(session(null, 'u2'), 'u1', 'k1')).toBe(false);
    expect(stillOpensTab(session(null, 'u1', 'k2'), 'u1', 'k1')).toBe(false);
    expect(stillOpensTab({state: 'signed_out'}, 'u1', 'k1')).toBe(false);
    expect(stillOpensTab(undefined, 'u1', 'k1')).toBe(false);
  });

  it('posts as the linked account, or any while none is linked', () => {
    expect(canPostAs(session('42'), '42')).toBe(true);
    expect(canPostAs(session(null), '42')).toBe(true);
    expect(canPostAs(session('42'), '43')).toBe(false);
    expect(canPostAs(session(null), '')).toBe(false);
    expect(canPostAs({state: 'signed_out'}, '42')).toBe(false);
    expect(canPostAs(undefined, '42')).toBe(false);
  });
});

describe('Embedded tab: which messages can go on a task', () => {
  const message = (mid: number, pFlags = {}) => ({_: 'message', mid, pFlags} as any);

  it('only one the server has', () => {
    expect(isOnServer(message(4294967300))).toBe(true);
    expect(isOnServer(message(1234))).toBe(true);
    expect(isOnServer(message(4294967300.0001))).toBe(false);
    expect(isOnServer(message(4294967300, {is_outgoing: true}))).toBe(false);
    expect(isOnServer({_: 'messageService', mid: 1234, pFlags: {}} as any)).toBe(false);
    expect(isOnServer(undefined)).toBe(false);
  });
});
