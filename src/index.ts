import express from 'express';
import config from './config/env';
import routes from './routes';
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

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Request logging middleware
app.use((req, res, next) => {
  logger.http(`${req.method} ${req.url}`);
  next();
});

// Routes
app.use('/api', routes);

// Default route
app.get('/', (req, res) => {
  res.status(200).send('AI Customer Service Agent is running');
});

// Error handling middleware
app.use((err: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
  logger.error(`Unhandled error: ${err.message}`, err);
  res.status(500).json({ error: 'Internal server error' });
});

// Start server
const PORT = config.port;
app.listen(PORT, () => {
  logger.info(`Server running on port ${PORT} in ${config.environment} mode`);
}); 