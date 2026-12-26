import { recentExchanges, type QueuedGatewayEvent } from '../storage';
import { getConversations } from './conversation.service';
import { getAI } from './ai.service';

type Incoming = Pick<QueuedGatewayEvent, 'id' | 'tenant_id' | 'connection_id' | 'sender' | 'text'>;

/** Generates, validates and persists the answer to one queued message. */
export async function answerMessage(
  message: Incoming,
  save: (reply: string) => Promise<boolean>,
  channel?: 'web',
): Promise<string> {
  const conversationId = `${message.connection_id}:${message.sender}`;
  const conversations = getConversations(message.tenant_id);
  await conversations.restoreHistory(conversationId, () =>
    recentExchanges(message.tenant_id, message.connection_id, message.sender, message.id),
  );
  const context = conversations.addUserMessage(conversationId, message.text);
  if (channel) context.metadata = { ...context.metadata, channel };
  const response = await getAI(message.tenant_id).processMessage(context);
  if (!response.content || Array.from(response.content).length > 4096)
    throw new Error('Invalid response');
  if (!(await save(response.content))) throw new Error('Could not save response');
  conversations.addAssistantMessage(conversationId, response.content, response.intent);
  return response.content;
}
