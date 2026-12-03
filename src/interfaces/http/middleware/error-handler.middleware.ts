import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../../../domain/errors/app-error';
import type { ILogger } from '../../../domain/ports/logger.port';

export function createErrorHandlerMiddleware(logger: ILogger, isProduction: boolean) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    if (err instanceof AppError) {
      logger.warn('Handled application error', {
        code: err.code,
        statusCode: err.statusCode,
        path: req.originalUrl,
        message: err.message
      });

      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
          ...(err.details !== undefined ? { details: err.details } : {})
        }
      });
      return;
    }

    const message = err instanceof Error ? err.message : String(err);
    logger.error('Unhandled error', {
      path: req.originalUrl,
      error: message,
      ...(err instanceof Error && err.stack !== undefined ? { stack: err.stack } : {})
    });

    res.status(500).json({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: isProduction ? 'An unexpected error occurred' : message
      }
    });
  };
}
