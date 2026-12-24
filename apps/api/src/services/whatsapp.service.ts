import axios from 'axios';
import config from '../config/env';
import { 
  WhatsAppMessage, 
  WhatsAppSendMessageResponse, 
  MessageReadResponse 
} from '../interfaces/whatsapp';
import logger from '../utils/logger';

class WhatsAppService {
  private apiUrl: string;
  private token: string;
  private phoneNumberId: string;

  constructor() {
    this.token = config.whatsapp.token;
    this.phoneNumberId = config.whatsapp.phoneNumberId;
    this.apiUrl = `https://graph.facebook.com/v18.0/${this.phoneNumberId}`;
    
    logger.info('WhatsApp service initialized');
  }

  /**
   * Send a text message to a WhatsApp user
   * @param to Recipient's phone number (with country code)
   * @param text Message content
   * @returns Promise with the API response
   */
  async sendTextMessage(to: string, text: string): Promise<WhatsAppSendMessageResponse> {
    try {
      logger.debug(`Sending text message to ${to}: ${text.substring(0, 50)}...`);
      const response = await axios.post(
        `${this.apiUrl}/messages`,
        {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to,
          type: 'text',
          text: { body: text },
        },
        {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.token}`,
          },
        }
      );
      logger.debug(`Message sent successfully to ${to}, message ID: ${response.data?.messages?.[0]?.id || 'unknown'}`);
      return response.data;
    } catch (error) {
      logger.error(`Error sending WhatsApp message to ${to}:`, error);
      throw error;
    }
  }

  /**
   * Send an interactive list message with options
   * @param to Recipient's phone number
   * @param headerText Header text
   * @param bodyText Main message body
   * @param buttonText Button text to show list
   * @param sections List sections with options
   * @returns Promise with API response
   */
  async sendListMessage(
    to: string,
    headerText: string,
    bodyText: string,
    buttonText: string,
    sections: Array<{
      title: string;
      rows: Array<{
        id: string;
        title: string;
        description?: string;
      }>;
    }>
  ): Promise<WhatsAppSendMessageResponse> {
    try {
      logger.debug(`Sending list message to ${to} with ${sections.length} sections`);
      const response = await axios.post(
        `${this.apiUrl}/messages`,
        {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to,
          type: 'interactive',
          interactive: {
            type: 'list',
            header: {
              type: 'text',
              text: headerText,
            },
            body: {
              text: bodyText,
            },
            action: {
              button: buttonText,
              sections,
            },
          },
        },
        {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.token}`,
          },
        }
      );
      logger.debug(`List message sent successfully to ${to}`);
      return response.data;
    } catch (error) {
      logger.error(`Error sending WhatsApp list message to ${to}:`, error);
      throw error;
    }
  }

  /**
   * Send button message with up to 3 quick reply buttons
   * @param to Recipient's phone number
   * @param bodyText Main message text
   * @param buttons Array of button objects
   * @returns Promise with API response
   */
  async sendButtonMessage(
    to: string,
    bodyText: string,
    buttons: Array<{
      type: 'reply';
      reply: {
        id: string;
        title: string;
      };
    }>
  ): Promise<WhatsAppSendMessageResponse> {
    try {
      logger.debug(`Sending button message to ${to} with ${buttons.length} buttons`);
      const response = await axios.post(
        `${this.apiUrl}/messages`,
        {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to,
          type: 'interactive',
          interactive: {
            type: 'button',
            body: {
              text: bodyText,
            },
            action: {
              buttons: buttons,
            },
          },
        },
        {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.token}`,
          },
        }
      );
      logger.debug(`Button message sent successfully to ${to}`);
      return response.data;
    } catch (error) {
      logger.error(`Error sending WhatsApp button message to ${to}:`, error);
      throw error;
    }
  }

  /**
   * Mark a message as read
   * @param messageId ID of the message to mark as read
   * @returns Promise with API response
   */
  async markMessageAsRead(messageId: string): Promise<MessageReadResponse> {
    try {
      logger.debug(`Marking message ${messageId} as read`);
      const response = await axios.post(
        `${this.apiUrl}/messages`,
        {
          messaging_product: 'whatsapp',
          status: 'read',
          message_id: messageId,
        },
        {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.token}`,
          },
        }
      );
      return { success: true };
    } catch (error) {
      logger.error(`Error marking message ${messageId} as read:`, error);
      throw error;
    }
  }

  /**
   * Process incoming WhatsApp message
   * @param message The incoming WhatsApp message
   * @returns Processed message object with text content
   */
  processIncomingMessage(message: WhatsAppMessage): {
    from: string;
    text: string;
    messageId: string;
    timestamp: string;
    type: string;
  } {
    let text = '';
    
    switch (message.type) {
      case 'text':
        text = message.text?.body || '';
        break;
      case 'button':
        text = message.button?.text || '';
        break;
      case 'interactive':
        if (message.interactive?.button_reply) {
          text = message.interactive.button_reply.title;
        } else if (message.interactive?.list_reply) {
          text = message.interactive.list_reply.title;
        }
        break;
      default:
        text = `[${message.type} message received]`;
    }

    return {
      from: message.from,
      text,
      messageId: message.id,
      timestamp: message.timestamp,
      type: message.type,
    };
  }
}

export default new WhatsAppService(); 