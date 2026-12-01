import pause from '@helpers/schedulers/pause';
import {ChatType} from '@components/chat/chatType';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {POST_TO_CHAT_OPEN_WAIT_MS} from '@lib/embed/tasks/constants';

/** The chat the tab shows: its peer, topic and kind of view. */
export type OpenChat = {peerId: PeerId, threadId?: number, type?: ChatType};

/**
 * Whether the tab has to open the group (or move in it) for a post: not when it already shows the group's own view
 * (not a topic, a search or its scheduled messages) and nothing is to be scrolled to.
 */
export function needsOpening(open: OpenChat | undefined, peerId: PeerId, replyToMid?: number) {
  const showsGroup = open?.peerId === peerId && !open.threadId && (open.type ?? ChatType.Chat) === ChatType.Chat;
  return !showsGroup || !!replyToMid;
}

/**
 * Opens the group as a click on it in the chat list does (a forum in its all-messages view), at the replied-to
 * message when there is one, so the person sees the post arrive. For the eye only: it never holds the post up for
 * longer than a moment, and a failure is ignored.
 */
export async function openGroup(peerId: PeerId, replyToMid?: number) {
  try {
    const {appImManager} = hotReloadGuard;
    if(!appImManager || !needsOpening(appImManager.chat, peerId, replyToMid)) return;
    const opened = appImManager.setInnerPeer({peerId, ...(replyToMid && {lastMsgId: replyToMid})});
    await Promise.race([Promise.resolve(opened).catch((): void => {}), pause(POST_TO_CHAT_OPEN_WAIT_MS)]);
  } catch(err) {
    // * the post goes out all the same
  }
}
