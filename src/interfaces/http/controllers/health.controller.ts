import type { NextFunction, Request, Response } from 'express';
import type { HealthCheckService } from '../../../application/services/health-check.service';

export class HealthController {
  constructor(private readonly healthCheckService: HealthCheckService) {}

  public readonly check = async (
    _req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const { statusCode, report } = await this.healthCheckService.check();
      res.status(statusCode).json(report);
    } catch (err: unknown) {
      next(err);
    }
  };
}
