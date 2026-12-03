import pino from 'pino';
import type { ILogger, LogContext } from '../../domain/ports/logger.port';

export class PinoLogger implements ILogger {
  constructor(private readonly logger: pino.Logger) {}

  public debug(message: string, context?: LogContext): void {
    if (context !== undefined) {
      this.logger.debug(context, message);
      return;
    }
    this.logger.debug(message);
  }

  public info(message: string, context?: LogContext): void {
    if (context !== undefined) {
      this.logger.info(context, message);
      return;
    }
    this.logger.info(message);
  }

  public warn(message: string, context?: LogContext): void {
    if (context !== undefined) {
      this.logger.warn(context, message);
      return;
    }
    this.logger.warn(message);
  }

  public error(message: string, context?: LogContext): void {
    if (context !== undefined) {
      this.logger.error(context, message);
      return;
    }
    this.logger.error(message);
  }

  public child(bindings: LogContext): ILogger {
    return new PinoLogger(this.logger.child(bindings));
  }
}

export interface CreateLoggerOptions {
  readonly level: string;
  readonly name?: string;
}

export function createLogger(options: CreateLoggerOptions): ILogger {
  const instance = pino({
    level: options.level,
    ...(options.name !== undefined ? { name: options.name } : {})
  });
  return new PinoLogger(instance);
}
