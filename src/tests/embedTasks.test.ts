import {describe, expect, it} from 'vitest';
import type {Chat} from '@layer';
import clipText from '@lib/embed/clipText';
import {fromBotApiChatId, isChatOfKind, isGroupChat, toBotApiChatId} from '@lib/embed/tasks/chatIds';
import {POST_TO_CHAT_TEXT_MAX} from '@lib/embed/tasks/constants';
import {parsePostToChat} from '@lib/embed/tasks/hostRequests';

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
    expect(parsePostToChat(request)).toEqual({requestId: 'r1', chatId: '-1001234567890', text: 'Slab poured'});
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
