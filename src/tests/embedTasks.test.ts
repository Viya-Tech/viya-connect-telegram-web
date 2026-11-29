import {describe, expect, it, vi} from 'vitest';
import type {Chat} from '@layer';
import clipText from '@lib/embed/clipText';
import {fromBotApiChatId, isChatOfKind, isGroupChat, toBotApiChatId} from '@lib/embed/tasks/chatIds';
import {POST_TO_CHAT_TEXT_MAX} from '@lib/embed/tasks/constants';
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
    expect(parsePostToChat(request)).toEqual({requestId: 'r1', chatId: '-1001234567890', text: 'Slab poured', replyToMessageId: null});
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
    for(const replyToMessageId of [0, -5, 1.5, '42', Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, {}]) {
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
      request: {requestId: 'r', chatId: '-1', text: 'hi', replyToMessageId: null}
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
