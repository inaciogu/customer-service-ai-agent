import { Request, Response, NextFunction } from 'express';
import logger from './logger';

/**
 * Wraps async route handlers to properly handle promise rejections
 * @param fn Async route handler function
 * @returns Express route handler with proper error handling
 */
export const asyncHandler = (fn: (req: Request, res: Response, next: NextFunction) => Promise<any>) => {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(error => {
      logger.error('Unhandled error in route handler:', error);
      next(error);
    });
  };
}; 