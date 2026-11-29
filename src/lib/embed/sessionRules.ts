import type {HostSession} from '@lib/embed/types';

/**
 * Whether the host's session still opens this tab: the same person signed in, with no other key. A sign-out, someone
 * else, or a new key locks it.
 */
export function stillOpensTab(session: HostSession, userId: string, tabKey: string) {
  return session?.state === 'signed_in' &&
    session.userId === userId &&
    (!session.tabKey || session.tabKey === tabKey);
}

/**
 * Whether the host's posts may go out as the Telegram account `accountId`: the person is signed in to the host, and
 * the account is the one linked to them, or none is linked yet.
 */
export function canPostAs(session: HostSession, accountId: string) {
  return session?.state === 'signed_in' && !!accountId && (!session.telegramId || session.telegramId === accountId);
}
