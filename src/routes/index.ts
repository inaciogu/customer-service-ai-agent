import { Router } from 'express';
import webhookController from '../controllers/webhook.controller';
import knowledgeRoutes from './knowledge.routes';
import aiService from '../services/ai.service';
import { asyncHandler } from '../utils/route-handler';
import conversationService from '../services/conversation.service';
import calendarService from '../services/calendar.service';
import logger from '../utils/logger';

const router = Router();

// WhatsApp webhook routes
router.get('/webhook', webhookController.verifyWebhook);
router.post('/webhook', webhookController.handleWebhook.bind(webhookController));

// Knowledge base routes
router.use('/knowledge', knowledgeRoutes);

// Health check endpoint
router.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Test route for AI with knowledge integration
router.post('/test/ai', asyncHandler(async (req, res) => {
  const { message } = req.body;
  
  if (!message) {
    return res.status(400).json({
      success: false,
      message: 'Message is required',
    });
  }
  
  // Create a conversation context
  const context = conversationService.getOrCreateConversation('test-user');  
  context.messages.push({
    role: 'user',
    content: message,
  });
  
  // Process the message using the AI service
  const response = await aiService.processMessage(context);
  
  res.status(200).json({
    success: true,
    response,
  });
}));

router.get('/calendar/auth', (req, res) => {
  try {
    const authUrl = calendarService.getAuthUrl();
    res.redirect(authUrl);
  } catch (error) {
    logger.error('Error generating auth URL:', error);
    res.status(500).send('Erro ao gerar URL de autenticação. Verifique os logs para mais detalhes.');
  }
});

router.get('/auth/google/callback', asyncHandler(async (req, res) => {
  const { code } = req.query;
  
  if (!code || typeof code !== 'string') {
    return res.status(400).send('Código de autorização ausente ou inválido');
  }
  
  await calendarService.setCredentials(code);
  res.send('Autenticação com Google Calendar concluída com sucesso! Você pode fechar esta janela.');
}));

export default router; 