import { Request, Response } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import config from '../config/env';
import { getEstablishment } from '../storage';
import { WhatsAppWebhookEvent, WhatsAppWebhookMessageData } from '../interfaces/whatsapp';
import messageProcessorService from '../services/message-processor.service';
import logger from '../utils/logger';

class WebhookController {
  verifyWebhook(req: Request, res: Response): void {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    if (
      mode === 'subscribe' &&
      token === config.whatsapp.verifyToken &&
      typeof challenge === 'string'
    ) {
      res.status(200).send(challenge);
      return;
    }
    res.sendStatus(403);
  }

  async handleWebhook(req: Request, res: Response): Promise<void> {
    const tenantId = config.legacyTenantId;
    const raw = (req as Request & { rawBody?: Buffer }).rawBody;
    const supplied = req.get('x-hub-signature-256');
    if (
      !tenantId ||
      !config.whatsapp.appSecret ||
      !raw ||
      !supplied ||
      !/^sha256=[a-f0-9]{64}$/.test(supplied)
    ) {
      res.sendStatus(401);
      return;
    }
    const expected = createHmac('sha256', config.whatsapp.appSecret).update(raw).digest();
    const actual = Buffer.from(supplied.slice(7), 'hex');
    if (!timingSafeEqual(expected, actual)) {
      res.sendStatus(401);
      return;
    }
    try {
      // Fail closed if the configured tenant no longer exists.
      if (!(await getEstablishment(tenantId))) {
        res.sendStatus(403);
        return;
      }
    } catch {
      res.sendStatus(403);
      return;
    }
    const body: WhatsAppWebhookEvent = req.body;
    if (body?.object !== 'whatsapp_business_account' || !Array.isArray(body.entry)) {
      res.sendStatus(400);
      return;
    }
    res.status(200).send('EVENT_RECEIVED');
    try {
      for (const entry of body.entry) {
        for (const change of entry.changes ?? []) {
          if (
            change.field === 'messages' &&
            change.value?.metadata?.phone_number_id === config.whatsapp.phoneNumberId &&
            change.value?.messages?.length
          ) {
            await messageProcessorService.processMessages(
              tenantId,
              change.value as WhatsAppWebhookMessageData,
            );
          }
        }
      }
    } catch {
      logger.error('Error handling webhook');
    }
  }
}

export default new WebhookController();
