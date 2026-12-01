import type {Message, MessageReplyHeader} from '@layer';
import type {AppManagers} from '@lib/managers';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import getPeerTitle from '@components/wrappers/getPeerTitle';
import {sendToHostWindow} from '@lib/embed/bridge';
import clipText from '@lib/embed/clipText';
import {toBotApiChatId} from '@lib/embed/tasks/chatIds';
import {TASK_REPLY_TEXT_MAX, TASK_TEXT_MAX} from '@lib/embed/tasks/constants';
import type {HostOutgoing} from '@lib/embed/types';

/** The group a message is in. */
export type TaskGroup = {peerId: PeerId, isChannel: boolean};

/** Whether the message answers another. In a forum a topic's messages point at the topic's first one: no reply. */
function isReply(message: Message.message) {
  const replyTo = message.reply_to;
  if(replyTo?._ !== 'messageReplyHeader' || !replyTo.reply_to_msg_id) return false;
  return !replyTo.pFlags.forum_topic || !!replyTo.reply_to_top_id;
}

/**
 * The text of the message it replies to (fetched when it isn't here), or the part it quotes; null when unknown, or
 * when that message is protected (no copying, as for Copy and Forward).
 */
async function replyToTextOf(managers: AppManagers, message: Message.message): Promise<string | null> {
  if(!isReply(message)) return null;
  const replied = await managers.appMessagesManager.fetchMessageReplyTo(message).catch((): undefined => undefined);
  if(replied && !(await managers.appMessagesManager.canForward(replied as Message.message))) return null;
  const text = (replied as Message.message)?._ === 'message' && (replied as Message.message).message ||
    (message.reply_to as MessageReplyHeader.messageReplyHeader).quote_text;
  return text ? clipText(text, TASK_REPLY_TEXT_MAX) : null;
}

/** "Add to a task": the message, as the host keeps it on a task. */
export async function taskUpdateOf(managers: AppManagers, group: TaskGroup, message: Message.message): Promise<HostOutgoing> {
  const {fromId} = message;
  const [title, sender, username, replyToText] = await Promise.all([
    getPeerTitle({peerId: group.peerId, plainText: true}),
    fromId ? getPeerTitle({peerId: fromId, plainText: true}) : '',
    fromId ? managers.appPeersManager.getPeerUsername(fromId) : '',
    replyToTextOf(managers, message)
  ]);

  return {
    type: 'task-update',
    chat: {id: toBotApiChatId(group.peerId, group.isChannel), title},
    message: {
      id: getServerMessageId(message.mid),
      sender,
      senderUsername: username || null,
      date: message.date,
      text: clipText(message.message || '', TASK_TEXT_MAX),
      replyToText
    }
  };
}

/** Hands the message to the host app, which asks which of the site's open tasks it goes on. */
export async function sendTaskUpdate(managers: AppManagers, group: TaskGroup, message: Message.message) {
  sendToHostWindow(await taskUpdateOf(managers, group, message));
}
