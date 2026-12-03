export class AppError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly details?: unknown;

  constructor(code: string, message: string, statusCode: number, details?: unknown) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.statusCode = statusCode;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super('VALIDATION_ERROR', message, 400, details);
  }
}

export class UpstreamUnavailableError extends AppError {
  constructor(message: string, details?: unknown) {
    super('UPSTREAM_UNAVAILABLE', message, 503, details);
  }
}

export class CacheError extends AppError {
  constructor(message: string, details?: unknown) {
    super('CACHE_ERROR', message, 500, details);
  }
}
