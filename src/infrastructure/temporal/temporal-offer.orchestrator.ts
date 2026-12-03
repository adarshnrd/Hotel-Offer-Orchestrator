import { randomUUID } from 'crypto';
import { ApplicationFailure, Client, WorkflowFailedError } from '@temporalio/client';
import type { AggregateHotelOffersInput } from '../../application/workflows/hotel-offer.workflow';
import { UpstreamUnavailableError } from '../../domain/errors/app-error';
import type {
  BestHotelOffer,
  DependencyHealth,
  OfferAggregationOptions
} from '../../domain/models/hotel';
import type { ILogger } from '../../domain/ports/logger.port';
import type { IOfferOrchestrator } from '../../domain/ports/offer-orchestrator.port';

export interface TemporalOfferOrchestratorDeps {
  readonly client: Client;
  readonly taskQueue: string;
  readonly logger: ILogger;
}

function hasBothSuppliersFailure(err: unknown): boolean {
  let current: unknown = err;
  while (current !== undefined && current !== null) {
    if (current instanceof ApplicationFailure && current.type === 'BOTH_SUPPLIERS_UNAVAILABLE') {
      return true;
    }
    if (typeof current === 'object' && 'cause' in current) {
      current = (current as { cause?: unknown }).cause;
    } else {
      break;
    }
  }
  return false;
}

export class TemporalOfferOrchestrator implements IOfferOrchestrator {
  constructor(private readonly deps: TemporalOfferOrchestratorDeps) {}

  public async aggregateOffers(
    city: string,
    options?: OfferAggregationOptions
  ): Promise<readonly BestHotelOffer[]> {
    const normalizedCity = city.trim().toLowerCase();
    const workflowId = `hotel-offers-${normalizedCity}-${randomUUID()}`;

    const workflowInput: AggregateHotelOffersInput = {
      city: normalizedCity,
      ...(options?.simulateDown !== undefined ? { simulateDown: options.simulateDown } : {})
    };

    const startedAt = Date.now();
    this.deps.logger.info('Executing Temporal workflow', {
      workflowId,
      city: normalizedCity,
      taskQueue: this.deps.taskQueue
    });

    try {
      const result = await this.deps.client.workflow.execute<
        (input: AggregateHotelOffersInput) => Promise<BestHotelOffer[]>
      >('aggregateHotelOffersWorkflow', {
        taskQueue: this.deps.taskQueue,
        workflowId,
        args: [workflowInput]
      });

      this.deps.logger.info('Temporal workflow completed', {
        workflowId,
        city: normalizedCity,
        offerCount: result.length,
        durationMs: Date.now() - startedAt
      });

      return result;
    } catch (err: unknown) {
      this.deps.logger.error('Temporal workflow failed', {
        workflowId,
        city: normalizedCity,
        durationMs: Date.now() - startedAt,
        error: err instanceof Error ? err.message : String(err)
      });

      if (err instanceof WorkflowFailedError && hasBothSuppliersFailure(err)) {
        throw new UpstreamUnavailableError('Both hotel suppliers are currently unavailable');
      }

      throw new UpstreamUnavailableError('Hotel offer orchestration failed', {
        workflowId
      });
    }
  }

  public async checkTemporalHealth(): Promise<DependencyHealth> {
    const startedAt = Date.now();
    try {
      await this.deps.client.connection.workflowService.getSystemInfo({});
      return { status: 'up', latencyMs: Date.now() - startedAt };
    } catch (err: unknown) {
      const latencyMs = Date.now() - startedAt;
      const detail = err instanceof Error ? err.message : String(err);
      return { status: 'down', latencyMs, detail };
    }
  }
}
