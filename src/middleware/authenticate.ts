import { Request, Response, NextFunction } from 'express';
import config from '../config/env';
import logger from '../utils/logger';

/**
 * Middleware to authenticate API requests
 * This is a simple API key authentication. In a production environment,
 * consider using more robust authentication like JWT or OAuth.
 */
const authenticateMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  try {
    // Get API key from request header
    const apiKey = req.headers['x-api-key'];
    
    // Check if API key is provided
    if (!apiKey) {
      res.status(401).json({
        success: false,
        message: 'API key is required',
      });
      return;
    }
    
    // Check if API key is valid
    if (apiKey !== config.apiKey) {
      logger.warn(`Invalid API key attempt: ${apiKey.toString().substring(0, 5)}...`);
      res.status(401).json({
        success: false,
        message: 'Invalid API key',
      });
      return;
    }
    
    // API key is valid, proceed to the next middleware or route handler
    next();
  } catch (error) {
    logger.error('Error in authentication middleware:', error);
    res.status(500).json({
      success: false,
      message: 'Authentication error',
    });
  }
};

export default authenticateMiddleware; 