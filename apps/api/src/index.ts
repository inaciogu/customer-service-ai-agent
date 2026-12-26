import express from 'express';
import config from './config/env';
import integrations from './routes/integrations';
import { initializeStorage } from './storage';
import gatewayEvents from './routes/gateway-events';
import { widgetApi, widgetPages } from './routes/widget';
import logger from './utils/logger';
import path from 'path';

// Create logs directory if it doesn't exist
import fs from 'fs';
import { promisify } from 'util';

const mkdirAsync = promisify(fs.mkdir);

// Ensure logs directory exists
(async () => {
  try {
    await mkdirAsync(path.join(process.cwd(), 'logs'), { recursive: true });
    logger.info('Logs directory created or already exists');
  } catch (error) {
    logger.error('Failed to create logs directory:', error);
  }
})();

const app = express();
// Rate limits use req.ip, so only trust the proxies actually in front of the app.
app.set('trust proxy', config.trustProxyHops);

// Middleware
app.use(
  express.json({
    verify(req, _res, buffer) {
      if (['/api/webhook', '/api/webhooks/gateway'].includes(req.url?.split('?')[0] ?? '')) {
        (req as express.Request & { rawBody: Buffer }).rawBody = buffer;
      }
    },
  }),
);
app.use(express.urlencoded({ extended: true }));

// Request logging middleware
app.use((req, res, next) => {
  logger.http(`${req.method} ${req.path}`);
  next();
});

const messagingEnabled = Boolean(
  config.gateway.webhookSecret &&
    config.gateway.url &&
    config.gateway.apiKey &&
    config.openai.apiKey,
);
if (messagingEnabled) {
  if (config.gateway.webhookSecret === config.gateway.apiKey) {
    throw new Error('Use a separate signing secret for gateway webhooks');
  }
  app.use('/api/webhooks/gateway', gatewayEvents);
} else {
  app.post('/api/webhooks/gateway', (_req, res) => {
    res.sendStatus(503);
  });
}

// Public widget API: it never reads the dashboard session.
app.use('/api/widget', widgetApi());
app.use('/api', integrations);
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

if (config.openai.apiKey) {
  const agentRoutes = require('./routes').default;
  // Do not expose a billable testing endpoint on a publicly registered deployment.
  if (config.environment === 'production') {
    app.all('/api/test/ai', (_req, res) => {
      res.sendStatus(404);
    });
  }
  app.use('/api', agentRoutes);
} else {
  logger.warn('Agent routes disabled until OpenAI is configured');
}

app.use(widgetPages());
app.use(express.static(path.resolve(__dirname, '../../web/dist')));

// Error handling middleware
app.use((err: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
  logger.error(`Request failed: ${req.method} ${req.path}`);
  res.status(500).json({ error: 'Internal server error' });
});

// Start server
const PORT = config.port;
async function start() {
  await initializeStorage();
  if (messagingEnabled) {
    const { startGatewayWorker } = await import('./services/gateway-messages');
    await startGatewayWorker();
  }
  // Independent of the WhatsApp gateway; does nothing until OpenAI is configured.
  const { startWebWorker } = await import('./services/web-messages');
  await startWebWorker();
  app.listen(PORT, () => {
    logger.info(`Server running on port ${PORT} in ${config.environment} mode`);
  });
}

start().catch(() => {
  logger.error('Could not initialize database or message worker');
  process.exit(1);
});
