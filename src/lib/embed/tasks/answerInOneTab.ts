import pause from '@helpers/schedulers/pause';
import {POST_TO_CHAT_LOCK_HOLD_MS, POST_TO_CHAT_LOCK_PREFIX} from '@lib/embed/tasks/constants';

/**
 * Runs `answer` in one Telegram tab of the browser: every tab gets the host's request (the channel reaches them all),
 * and only the first to take the request's Web Lock answers it, so nothing is posted twice. The lock is held a while
 * after, so a copy that reaches another tab later finds it taken; resolves undefined in the tabs that don't answer.
 * Without the Locks API, this tab answers.
 */
export default function answerInOneTab<T>(requestId: string, answer: () => Promise<T>): Promise<T | undefined> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if(!locks) return answer();

  return new Promise<T | undefined>((resolve, reject) => {
    locks.request(POST_TO_CHAT_LOCK_PREFIX + requestId, {ifAvailable: true}, async(lock) => {
      if(!lock) {
        resolve(undefined);
        return;
      }

      await answer().then(resolve, reject);
      await pause(POST_TO_CHAT_LOCK_HOLD_MS);
    }).catch(reject);
  });
}
