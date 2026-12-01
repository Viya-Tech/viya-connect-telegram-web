import type {Message} from '@layer';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import {isTempId} from '@appManagers/utils/messages/isTempId';

/**
 * Whether the message is on the server, so a task can point at it by its id: not one still going out or that
 * failed to (`is_outgoing`, a temporary id), nor one that lives in this tab only (an ephemeral one, no server id).
 */
export function isOnServer(message: Message) {
  return message?._ === 'message' &&
    !message.pFlags.is_outgoing &&
    !isTempId(message.mid) &&
    getServerMessageId(message.mid) > 0;
}
