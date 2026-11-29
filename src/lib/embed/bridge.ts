import {Observable} from 'rxjs';
import {hotEffect} from '@helpers/hotModule';
import {randomLong} from '@helpers/random';

import {TELEGRAM_SOURCE, HOST_CHANNEL, HOST_ORIGINS, HOST_SEEN_IDS_LIMIT, HOST_SOURCE, IS_EMBEDDED} from '@lib/embed/constants';
import {isFromHostWindow} from '@lib/embed/hostWindow';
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
const telegramState = createTelegramStateReporter((state) => sendToHostWindow({type: 'telegram-state', ...state}));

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

/** Only the host's own window asks, so only this tab answers: posted as the account, or "locked". */
async function onPostToChat(request: PostToChatRequest) {
  const handler = postToChatHandler;
  const posted = await (handler ? handler(request) : Promise.resolve(LOCKED)).catch((): ChatPosted => FAILED);
  sendToHostWindow({type: 'chat-posted', requestId: request.requestId, ...posted});
}

/** What the host asks of the tab: only from its own window, never over the channel, which any page of the origin has. */
const HOST_REQUESTS = new Set(['post-to-chat', 'state-request']);

/**
 * Only the host app's own messages, each once: `session` from a trusted origin or the channel (a sign-out reaches
 * every tab), `post-to-chat` and `state-request` only from the host's own window.
 */
function onMessage(data: any, fromHostWindow: boolean) {
  if(data?.source !== HOST_SOURCE || typeof data.id !== 'string') return;
  if(data.type !== 'session' && !(HOST_REQUESTS.has(data.type) && fromHostWindow)) return;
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
    if(HOST_ORIGINS.has(event.origin)) onMessage(event.data, isFromHostWindow(event, hostWindows(), HOST_ORIGINS));
  };
  const onChannelMessage = (event: MessageEvent) => onMessage(event.data, false);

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

/** The host app's own windows: the frame's parent, and the popup's opener. */
function hostWindows(): Window[] {
  return [window.parent !== window ? window.parent : undefined, window.opener as Window].filter(Boolean);
}

function postToHostWindows(payload: object) {
  for(const target of hostWindows()) {
    try {
      hostTargetOrigins().forEach((origin) => target.postMessage(payload, origin));
    } catch(err) {
      // * the opener navigated away or closed
    }
  }
}

/** Only to the frame's parent or the popup's opener: what no other page of the origin may read (a message, an account). */
export function sendToHostWindow(message: HostOutgoing) {
  postToHostWindows({source: TELEGRAM_SOURCE, id: randomLong(), ...message});
}

/** To the frame's parent or the popup's opener, and the channel: the host app drops the copy it already has. */
export function sendToHost(message: HostOutgoing) {
  const payload = {source: TELEGRAM_SOURCE, id: randomLong(), ...message};
  postToHostWindows(payload);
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
