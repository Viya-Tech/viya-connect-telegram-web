import {Observable} from 'rxjs';
import {hotEffect} from '@helpers/hotModule';
import {randomLong} from '@helpers/random';
import pause from '@helpers/schedulers/pause';

import {TELEGRAM_SOURCE, HOST_CHANNEL, HOST_ORIGINS, HOST_SEEN_IDS_LIMIT, HOST_SOURCE, IS_EMBEDDED} from '@lib/embed/constants';
import answerInOneTab from '@lib/embed/tasks/answerInOneTab';
import {POST_TO_CHAT_LOCKED_DELAY_MS} from '@lib/embed/tasks/constants';
import {parseHostRequest} from '@lib/embed/tasks/hostRequests';
import {createTelegramStateReporter} from '@lib/embed/telegramState';
import type {ChatPosted, HostOutgoing, HostSession, PostToChatRequest, TelegramState} from '@lib/embed/types';

/** Posts the host's text as the Telegram account signed in to this tab (`@lib/embed/tasks/postToChat`). */
export type PostToChatHandler = (request: PostToChatRequest) => Promise<ChatPosted>;

const seenIds: string[] = [];
const listeners = new Set<(session: HostSession) => void>();
let channel: BroadcastChannel;
let lastSession: HostSession;
/** Set while a Telegram account is signed in and unlocked here; until then every `post-to-chat` is answered "locked". */
let postToChatHandler: PostToChatHandler;

/** Whether a Telegram account is signed in and unlocked here, as the host was told. */
const telegramState = createTelegramStateReporter((state) => sendToHost({type: 'telegram-state', ...state}));

const LOCKED: ChatPosted = {ok: false, messageId: null, reason: 'locked'};
const FAILED: ChatPosted = {ok: false, messageId: null, reason: 'failed'};

function firstDelivery(id: string) {
  if(seenIds.includes(id)) return false;
  seenIds.push(id);
  if(seenIds.length > HOST_SEEN_IDS_LIMIT) seenIds.shift();
  return true;
}

function toSession(data: any): HostSession {
  if(data.state === 'signed_out') {
    return {state: 'signed_out'};
  }

  if(data.state !== 'signed_in' || typeof data.user?.id !== 'string') {
    return;
  }

  const {telegramId} = data.user;
  return {
    state: 'signed_in',
    userId: data.user.id,
    telegramId: typeof telegramId === 'string' ? telegramId : null,
    tabKey: typeof data.telegramTabKey === 'string' ? data.telegramTabKey : null,
    accessToken: typeof data.accessToken === 'string' ? data.accessToken : null
  };
}

function onSession(data: any) {
  const session = toSession(data);
  if(!session) return;

  lastSession = session;
  listeners.forEach((listener) => listener(session));
}

/** One tab of the browser answers; a locked one waits a moment first, so a signed-in tab gets to answer. */
async function onPostToChat(request: PostToChatRequest) {
  if(!postToChatHandler) await pause(POST_TO_CHAT_LOCKED_DELAY_MS);
  // * read when the tab answers: it may have been unlocked meanwhile
  const answer = () => postToChatHandler ? postToChatHandler(request) : Promise.resolve(LOCKED);
  const posted = await answerInOneTab(request.requestId, answer).catch((): ChatPosted => FAILED);
  if(posted) sendToHost({type: 'chat-posted', requestId: request.requestId, ...posted});
}

const HOST_TYPES = new Set(['session', 'post-to-chat', 'state-request']);

/** Only the host app's own `session`, `post-to-chat` and `state-request` messages, from its origin, each once. */
function onMessage(data: any) {
  if(data?.source !== HOST_SOURCE || typeof data.id !== 'string' || !HOST_TYPES.has(data.type)) return;
  if(!firstDelivery(data.id)) return;

  if(data.type === 'session') {
    onSession(data);
    return;
  }

  // * the chat menu loads the bridge in every build: only the host app's build answers
  const hostRequest = IS_EMBEDDED && parseHostRequest(data);
  if(!hostRequest) return;
  if(hostRequest.type === 'state-request') telegramState.answer();
  else void onPostToChat(hostRequest.request);
}

hotEffect(import.meta.hot, () => {
  const onWindowMessage = (event: MessageEvent) => {
    if(HOST_ORIGINS.has(event.origin)) onMessage(event.data);
  };
  const onChannelMessage = (event: MessageEvent) => onMessage(event.data);

  window.addEventListener('message', onWindowMessage);
  channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(HOST_CHANNEL);
  channel?.addEventListener('message', onChannelMessage);

  return () => {
    window.removeEventListener('message', onWindowMessage);
    channel?.close();
    channel = undefined;
  };
});

/**
 * The origin to post to: the parent frame's, as the browser reports it, when it's one this tab trusts; else each
 * trusted one (a wrong target just drops the message, so only the host's own window can read it).
 */
function hostTargetOrigins(): string[] {
  const parent = location.ancestorOrigins?.[0];
  return parent && HOST_ORIGINS.has(parent) ? [parent] : [...HOST_ORIGINS];
}

/** To the frame's parent or the popup's opener, and the channel: the host app drops the copy it already has. */
export function sendToHost(message: HostOutgoing) {
  const payload = {source: TELEGRAM_SOURCE, id: randomLong(), ...message};
  for(const target of [window.parent !== window ? window.parent : undefined, window.opener as Window]) {
    try {
      hostTargetOrigins().forEach((origin) => target?.postMessage(payload, origin));
    } catch(err) {
      // * the opener navigated away or closed: the channel still carries it
    }
  }

  channel?.postMessage(payload);
}

/** Every session the host app announces from now on. */
export function onHostSession(listener: (session: HostSession) => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getLastHostSession() {
  return lastSession;
}

/** The last session the host app announced, then every one after it. */
export function hostSession$() {
  return new Observable<HostSession>((subscriber) => {
    if(lastSession) subscriber.next(lastSession);
    return onHostSession((session) => subscriber.next(session));
  });
}

/** Who posts the host's `post-to-chat` texts: set once a Telegram account is signed in and unlocked, cleared when it isn't. */
export function setPostToChatHandler(handler: PostToChatHandler | undefined) {
  postToChatHandler = handler;
}

/** Tells the host whether a Telegram account is signed in and unlocked here (once per change). */
export function setTelegramState(state: TelegramState) {
  telegramState.set(state);
}
