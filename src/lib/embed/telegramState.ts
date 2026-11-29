import type {TelegramState} from '@lib/embed/types';

export const SIGNED_OUT: TelegramState = {signedIn: false, account: null};

export function isSameTelegramState(a: TelegramState, b: TelegramState) {
  if(!a || !b) return a === b;
  if(a.signedIn !== b.signedIn) return false;
  if(!a.signedIn || !b.signedIn) return true;
  return a.account.id === b.account.id &&
    a.account.username === b.account.username &&
    a.account.firstName === b.account.firstName;
}

/**
 * What the tab last knew of its Telegram account, told to the host with `send`: each change once (never the same
 * state twice in a row), and again whenever the host asks. Until the tab knows (it's still opening), it says nothing.
 */
export function createTelegramStateReporter(send: (state: TelegramState) => void) {
  let current: TelegramState;
  let lastSent: TelegramState;

  const sendNow = (state: TelegramState) => {
    lastSent = state;
    send(state);
  };

  return {
    /** The state changed (or was found): tells the host, unless it's what the host was told last. */
    set(state: TelegramState) {
      current = state;
      if(!isSameTelegramState(state, lastSent)) sendNow(state);
    },
    /** The host's `state-request`: the state now, when the tab knows it. */
    answer() {
      if(current) sendNow(current);
    },
    get current() {
      return current;
    }
  };
}
