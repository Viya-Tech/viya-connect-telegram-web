import {filter, firstValueFrom, fromEventPattern, map, merge, Observable, of, ReplaySubject, Subscription, take, timeout} from 'rxjs';
import type {Message} from '@layer';
import {randomLong} from '@helpers/random';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import {ObjectURLScope} from '@helpers/objectUrl';
import pause from '@helpers/schedulers/pause';
import type {AppManagers} from '@lib/managers';
import rootScope, {BroadcastEvents} from '@lib/rootScope';
import {
  POST_ERROR_WAIT_MS, POST_FILE_WAIT_MS, POST_TO_CHAT_ID_WAIT_MS, POST_VOICE_DURATION_WAIT_MS, URL_REFUSED
} from '@lib/embed/tasks/constants';
import {postFileKind, type PostText} from '@lib/embed/tasks/postContent';
import type {PostFile} from '@lib/embed/types';

/** Where a post goes: the group, as the account's managers reach it, and the message the first part answers. */
export type PostTarget = {managers: AppManagers, peerId: PeerId, replyToMsgId?: number};

type Appended = BroadcastEvents['history_append'];
type Sent = BroadcastEvents['message_sent'];
type Failed = BroadcastEvents['message_error'];

/** Telegram refused the url behind a link: the part goes again with the link as plain text. */
export const isUrlRefusal = (err: any) => URL_REFUSED.test(err?.type ?? '');

/**
 * Every message put in the group, sent, or failed from now on, kept until `stop`, so none is missed while a part
 * goes out. Each part is then found by its own temporary id, never by its text.
 */
function watchGroup(peerId: PeerId) {
  const appended = new ReplaySubject<Appended>();
  const sent = new ReplaySubject<Sent>();
  const failed = new ReplaySubject<Failed>();
  const events = <T extends 'history_append' | 'message_sent' | 'message_error'>(name: T) =>
    fromEventPattern<BroadcastEvents[T]>(
      (handler) => rootScope.addEventListener(name, handler),
      (handler) => rootScope.removeEventListener(name, handler)
    );
  const subscription = new Subscription();
  subscription.add(events('history_append').pipe(filter(({message}) => message?.peerId === peerId)).subscribe(appended));
  subscription.add(events('message_sent').pipe(filter(({message}) => message?.peerId === peerId)).subscribe(sent));
  subscription.add(events('message_error').pipe(filter((event) => event.peerId === peerId)).subscribe(failed));
  return {appended, sent, failed, stop: () => subscription.unsubscribe()};
}

type GroupWatch = ReturnType<typeof watchGroup>;

/** How the part with this temporary id went: its server id, or Telegram's refusal. */
function outcomeOf(watch: GroupWatch, tempId: number): Observable<{id: number} | {error: ApiError}> {
  return merge(
    watch.sent.pipe(filter((event) => event.tempId === tempId), map((event) => ({id: getServerMessageId(event.mid)}))),
    watch.failed.pipe(filter((event) => event.tempId === tempId), map((event) => ({error: event.error})))
  ).pipe(take(1));
}

/** Takes our own send Telegram refused out of the chat (its bubble with the error mark), as deleting it there would. */
async function dropFailed(target: PostTarget, tempId: number) {
  if(tempId) await target.managers.appMessagesManager.deleteMessages(target.peerId, [tempId]).catch((): void => {});
}

/**
 * Sends the text, as it is (no markdown read out of it), with its entities, as a reply when `replyToMsgId` is set.
 * It's found again by a random id of its own. Gives back its server id, or null when it doesn't show in a few
 * seconds. Rejects when the send fails; a link Telegram refused is taken out of the chat first (that message only),
 * for the plain one that follows.
 */
export async function sendTextPart(target: PostTarget, post: PostText): Promise<number | null> {
  const {managers, peerId, replyToMsgId} = target;
  const randomId = randomLong();
  const watch = watchGroup(peerId);
  const tempId$ = watch.appended.pipe(
    filter(({message}) => (message as Message.message).random_id === randomId),
    map(({message}) => message.mid),
    take(1)
  );
  const withinAMoment = <T>(source$: Observable<T>, wait: number) =>
    firstValueFrom(source$.pipe(timeout({first: wait, with: () => of(undefined as T)})));

  try {
    // * no threadId: a forum's message goes to its General topic (or the replied-to message's topic)
    const sending = managers.appMessagesManager.sendText({
      peerId, text: post.text, entities: post.entities, noMarkdown: true, replyToMsgId, randomId
    });
    try {
      await sending;
    } catch(err) {
      if(isUrlRefusal(err) && post.entities.length) await dropFailed(target, await withinAMoment(tempId$, POST_ERROR_WAIT_MS));
      throw err;
    }

    const tempId = await withinAMoment(tempId$, POST_TO_CHAT_ID_WAIT_MS);
    if(!tempId) return null;
    const outcome = await withinAMoment(outcomeOf(watch, tempId), POST_TO_CHAT_ID_WAIT_MS);
    return outcome && 'id' in outcome ? outcome.id : null;
  } finally {
    watch.stop();
  }
}

/** A photo's size, which Telegram's own sending needs; undefined when it isn't an image the browser can read. */
async function photoSize(blob: Blob) {
  try {
    const bitmap = await createImageBitmap(blob);
    const size = {width: bitmap.width, height: bitmap.height};
    bitmap.close();
    return size;
  } catch(err) {
    return undefined;
  }
}

/** A voice note's length in whole seconds, or 0 when the browser can't tell in a moment (Safari plays no Ogg). */
async function voiceDuration(blob: Blob) {
  const scope = new ObjectURLScope();
  const audio = new Audio();
  const duration = new Promise<number>((resolve) => {
    audio.addEventListener('loadedmetadata', () => resolve(Number.isFinite(audio.duration) ? Math.round(audio.duration) : 0), {once: true});
    audio.addEventListener('error', () => resolve(0), {once: true});
  });
  audio.preload = 'metadata';
  audio.src = scope.create(blob);
  try {
    return await Promise.race([duration, pause(POST_VOICE_DURATION_WAIT_MS).then(() => 0)]);
  } finally {
    audio.removeAttribute('src');
    scope.dispose();
  }
}

/** How Web K's sendFile takes the file: a photo with its size, a voice note with its length, audio, or a document. */
async function fileOptions(file: PostFile) {
  const kind = postFileKind(file.mimeType);
  if(kind === 'photo') {
    const size = await photoSize(file.blob);
    // * an image the browser can't read goes as a document, as it is
    return size ? {isMedia: true, ...size} : {isMedia: false};
  }

  if(kind === 'voice') return {isMedia: true, isVoiceMessage: true, duration: await voiceDuration(file.blob)};
  return {isMedia: kind === 'audio'};
}

/**
 * Sends one file as the account, with `caption` when there is one, and waits until it has gone out (upload and
 * all). Gives back its server id; rejects when the send fails or doesn't finish in time. A caption whose link
 * Telegram refused is taken out of the chat first, for the plain one that follows.
 */
export async function sendFilePart(target: PostTarget, file: PostFile, caption?: PostText): Promise<number> {
  const {managers, peerId, replyToMsgId} = target;
  const options = await fileOptions(file);
  const watch = watchGroup(peerId);
  try {
    const sending = await managers.appMessagesManager.sendFile({
      peerId,
      replyToMsgId,
      file: new File([file.blob], file.name, {type: file.mimeType}),
      caption: caption?.text,
      entities: caption?.entities,
      noMarkdown: true,
      ...options
    });
    const tempId = sending?.message?.mid;
    if(!tempId) throw new Error('NOT_SENT');

    const outcome = await firstValueFrom(outcomeOf(watch, tempId).pipe(timeout(POST_FILE_WAIT_MS)));
    if('error' in outcome) {
      if(isUrlRefusal(outcome.error) && caption?.entities.length) await dropFailed(target, tempId);
      throw outcome.error;
    }

    return outcome.id;
  } finally {
    watch.stop();
  }
}
