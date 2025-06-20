import { Request, Response } from 'express';
import config from '../config/env';
import whatsappService from '../services/whatsapp.service';
import conversationService from '../services/conversation.service';
import aiService from '../services/ai.service';
import calendarService from '../services/calendar.service';
import { WhatsAppWebhookEvent, WhatsAppWebhookMessageData } from '../interfaces/whatsapp';
import { CustomerIntent } from '../interfaces/ai';
import messageProcessorService from '../services/message-processor.service';
import logger from '../utils/logger';

class WebhookController {
  /**
   * Handle webhook verification from WhatsApp Business API
   * @param req Express request
   * @param res Express response
   */
  verifyWebhook(req: Request, res: Response): void {
    try {
      const mode = req.query['hub.mode'];
      const token = req.query['hub.verify_token'];
      const challenge = req.query['hub.challenge'];

      logger.debug(`Webhook verification request received: mode=${mode}, token=${token ? '***' : 'undefined'}`);

      // Check if a token and mode were sent
      if (mode && token) {
        // Check the mode and token sent are correct
        if (mode === 'subscribe' && token === config.whatsapp.verifyToken) {
          // Respond with the challenge token from the request
          logger.info('WEBHOOK_VERIFIED');
          res.status(200).send(challenge);
        } else {
          // Respond with 403 Forbidden if verify tokens do not match
          logger.warn('Webhook verification failed: Invalid verification token');
          res.sendStatus(403);
        }
      } else {
        // Respond with 400 Bad Request if required parameters are missing
        logger.warn('Webhook verification failed: Missing required parameters');
        res.sendStatus(400);
      }
    } catch (error) {
      logger.error('Error verifying webhook:', error);
      res.sendStatus(500);
    }
  }

  /**
   * Handle incoming messages from WhatsApp Business API
   * @param req Express request
   * @param res Express response
   */
  async handleWebhook(req: Request, res: Response): Promise<void> {
    try {
      // Acknowledge receipt immediately
      res.status(200).send('EVENT_RECEIVED');

      const body: WhatsAppWebhookEvent = req.body;

      logger.http(`Webhook event received: ${JSON.stringify(body.object)}`);

      // Checks if this is an event from a WhatsApp API
      if (body.object !== 'whatsapp_business_account') {
        logger.warn(`Received webhook event for unknown object type: ${body.object}`);
        return;
      }

      // Process each entry
      for (const entry of body.entry) {
        for (const change of entry.changes) {
          // Process messages
          if (
            change.field === 'messages' &&
            change.value.messages &&
            change.value.messages.length > 0
          ) {
            logger.info(`Processing ${change.value.messages.length} new message(s)`);
            await messageProcessorService.processMessages(change.value as WhatsAppWebhookMessageData);
          }
        }
      }
    } catch (error) {
      logger.error('Error handling webhook:', error);
    }
  }
}

export default new WebhookController(); 