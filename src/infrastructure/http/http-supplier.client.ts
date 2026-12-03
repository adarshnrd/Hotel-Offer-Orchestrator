import { z } from 'zod';
import { UpstreamUnavailableError } from '../../domain/errors/app-error';
import type { DependencyHealth, SupplierHotel, SupplierName } from '../../domain/models/hotel';
import type { ILogger } from '../../domain/ports/logger.port';
import type { FetchSupplierOptions, ISupplierClient } from '../../domain/ports/supplier-client.port';

const supplierHotelArraySchema = z.array(
  z.object({
    hotelId: z.string().min(1),
    name: z.string().min(1),
    price: z.number().finite().nonnegative(),
    city: z.string().min(1),
    commissionPct: z.number().finite().nonnegative()
  })
);

export interface HttpSupplierClientConfig {
  readonly supplierName: SupplierName;
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly logger: ILogger;
}

export class HttpSupplierClient implements ISupplierClient {
  public readonly supplierName: SupplierName;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly logger: ILogger;

  constructor(config: HttpSupplierClientConfig) {
    this.supplierName = config.supplierName;
    this.baseUrl = config.baseUrl;
    this.timeoutMs = config.timeoutMs;
    this.logger = config.logger;
  }

  public async fetchHotels(
    city: string,
    options?: FetchSupplierOptions
  ): Promise<readonly SupplierHotel[]> {
    const url = new URL(this.baseUrl);
    url.searchParams.set('city', city);
    if (options?.simulateDown === true) {
      url.searchParams.set('fail', 'true');
    }

    const startedAt = Date.now();
    let response: Response;
    try {
      response = await fetch(url.toString(), {
        method: 'GET',
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeoutMs)
      });
    } catch (err: unknown) {
      const durationMs = Date.now() - startedAt;
      const detail = err instanceof Error ? err.message : String(err);
      this.logger.warn('Supplier HTTP request failed', {
        supplier: this.supplierName,
        city,
        durationMs,
        error: detail
      });
      throw new UpstreamUnavailableError(`${this.supplierName} request failed: ${detail}`);
    }

    const durationMs = Date.now() - startedAt;
    if (!response.ok) {
      this.logger.warn('Supplier returned non-OK status', {
        supplier: this.supplierName,
        city,
        status: response.status,
        durationMs
      });
      throw new UpstreamUnavailableError(
        `${this.supplierName} returned HTTP ${response.status}`
      );
    }

    let rawJson: unknown;
    try {
      rawJson = await response.json();
    } catch {
      throw new UpstreamUnavailableError(`${this.supplierName} returned invalid JSON`);
    }

    const parsed = supplierHotelArraySchema.safeParse(rawJson);
    if (!parsed.success) {
      this.logger.error('Supplier response failed schema validation', {
        supplier: this.supplierName,
        city,
        issues: parsed.error.issues
      });
      throw new UpstreamUnavailableError(`${this.supplierName} returned malformed payload`);
    }

    this.logger.debug('Fetched hotels from supplier', {
      supplier: this.supplierName,
      city,
      count: parsed.data.length,
      durationMs
    });

    return parsed.data;
  }

  public async checkHealth(): Promise<DependencyHealth> {
    const startedAt = Date.now();
    try {
      const response = await fetch(this.baseUrl, {
        method: 'GET',
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeoutMs)
      });
      const latencyMs = Date.now() - startedAt;
      if (!response.ok) {
        return {
          status: 'down',
          latencyMs,
          detail: `HTTP ${response.status}`
        };
      }
      return { status: 'up', latencyMs };
    } catch (err: unknown) {
      const latencyMs = Date.now() - startedAt;
      const detail = err instanceof Error ? err.message : String(err);
      return { status: 'down', latencyMs, detail };
    }
  }
}
