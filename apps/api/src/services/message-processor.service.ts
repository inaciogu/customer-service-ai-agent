import whatsappService from './whatsapp.service';
import { getConversations } from './conversation.service';
import { getAI } from './ai.service';
import { 
  WhatsAppWebhookMessageData, 
  WhatsAppMessageContact, 
} from '../interfaces/whatsapp';
import logger from '../utils/logger';

class MessageProcessorService {
  /**
   * Process incoming WhatsApp messages
   * @param data Webhook data containing messages and contacts
   */
  async processMessages(tenantId: string, data: WhatsAppWebhookMessageData): Promise<void> {
    const conversationService = getConversations(tenantId);
    try {
      // Process each message
      for (const message of data.messages) {
        logger.info(`Processing message: ${message.id} from ${message.from}`);
        
        // Mark message as read
        await this.markMessageAsRead(message.id);

        // Extract sender info
        const sender = data.contacts?.find((contact: WhatsAppMessageContact) => contact.wa_id === message.from);
        const senderName = sender?.profile?.name || 'Customer';
        logger.debug(`Sender: ${senderName}`);

        // Process incoming message
        const processedMessage = whatsappService.processIncomingMessage(message);
        logger.debug(`Processed message text: ${processedMessage.text}`);
        
        // Add message to conversation
        const userId = processedMessage.from;
        const conversation = conversationService.addUserMessage(userId, processedMessage.text);
        
        // Update user name if available
        if (senderName && senderName !== 'Customer') {
          conversationService.updateMetadata(userId, { userName: senderName });
        }

        // Process with AI service
        logger.debug('Sending message to AI service for processing');
        const aiResponse = await getAI(tenantId).processMessage(conversation);
        
        if (aiResponse.content) {
          logger.debug(`Sending response to user: ${aiResponse.content.substring(0, 50)}...`);
          await whatsappService.sendTextMessage(userId, aiResponse.content);
          conversationService.addAssistantMessage(userId, aiResponse.content, aiResponse.intent);
        }
      }
    } catch (error) {
      logger.error('Error processing messages:', error);
    }
  }

  /**
   * Mark a message as read
   * @param messageId Message ID to mark as read
   */
  private async markMessageAsRead(messageId: string): Promise<void> {
    try {
      await whatsappService.markMessageAsRead(messageId);
      logger.debug(`Message ${messageId} marked as read`);
    } catch (error) {
      logger.error(`Failed to mark message ${messageId} as read:`, error);
    }
  }
}

export default new MessageProcessorService(); 