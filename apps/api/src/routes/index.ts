import { Router } from 'express';
import webhookController from '../controllers/webhook.controller';
import { getAI } from '../services/ai.service';
import { asyncHandler } from '../utils/route-handler';
import { getConversations } from '../services/conversation.service';
import config from '../config/env';
import knowledgeRoutes from './knowledge.routes';

const router = Router();

// Legacy direct messaging is explicitly tied to one establishment. The gateway's
// Coexistence connection is independent and does not forward messages yet.
if (
  config.legacyTenantId &&
  config.whatsapp.token &&
  config.whatsapp.phoneNumberId &&
  config.whatsapp.verifyToken &&
  config.whatsapp.appSecret
) {
  router.get('/webhook', webhookController.verifyWebhook.bind(webhookController));
  router.post('/webhook', webhookController.handleWebhook.bind(webhookController));
}

router.use(
  '/knowledge',
  (_req, res, next) => {
    if (!res.locals.tenantId) return res.sendStatus(401);
    if (!config.pinecone.apiKey || !config.pinecone.index || !config.openai.apiKey) {
      return res
        .status(503)
        .json({ success: false, message: 'Knowledge search is not configured' });
    }
    return next();
  },
  knowledgeRoutes,
);

router.post(
  '/test/ai',
  asyncHandler(async (req, res) => {
    if (!res.locals.tenantId) return res.sendStatus(401);
    const { message } = req.body ?? {};
    if (typeof message !== 'string' || !message.trim() || message.length > 10000) {
      return res.status(400).json({ success: false, message: 'Valid message is required' });
    }
    const conversationService = getConversations(res.locals.tenantId);
    const context = conversationService.addUserMessage('test-user', message);
    const response = await getAI(res.locals.tenantId).processMessage(context);
    conversationService.addAssistantMessage('test-user', response.content, response.intent);
    return res.json({ success: true, response });
  }),
);

export default router;
