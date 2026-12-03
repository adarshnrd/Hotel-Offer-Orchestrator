import type { Request } from 'express';
import { z } from 'zod';
import { ValidationError } from '../../../domain/errors/app-error';
import type { SimulateDownTarget } from '../../../domain/models/hotel';

export interface ValidatedHotelQuery {
  readonly city: string;
  readonly minPrice?: number;
  readonly maxPrice?: number;
  readonly simulateDown?: SimulateDownTarget;
}

function optionalNonNegativeNumber(field: string) {
  return z
    .string()
    .trim()
    .optional()
    .transform((raw, ctx): number | undefined => {
      if (raw === undefined || raw.length === 0) {
        return undefined;
      }
      const num = Number(raw);
      if (!Number.isFinite(num) || num < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${field} must be a non-negative finite number`
        });
        return z.NEVER;
      }
      return num;
    });
}

const querySchema = z
  .object({
    city: z
      .string({ required_error: 'city query parameter is required' })
      .trim()
      .min(1, 'city query parameter cannot be empty'),
    minPrice: optionalNonNegativeNumber('minPrice'),
    maxPrice: optionalNonNegativeNumber('maxPrice')
  })
  .superRefine((val, ctx) => {
    if (
      val.minPrice !== undefined &&
      val.maxPrice !== undefined &&
      val.minPrice > val.maxPrice
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['minPrice'],
        message: 'minPrice cannot be greater than maxPrice'
      });
    }
  });

const simulateDownSchema = z.enum(['supplierA', 'supplierB']);

export function parseHotelQuery(
  req: Request,
  enableFaultInjection: boolean
): ValidatedHotelQuery {
  const parsedQuery = querySchema.safeParse({
    city: req.query.city,
    minPrice: req.query.minPrice,
    maxPrice: req.query.maxPrice
  });

  if (!parsedQuery.success) {
    throw new ValidationError(
      'Invalid query parameters',
      parsedQuery.error.flatten().fieldErrors
    );
  }

  let simulateDown: SimulateDownTarget | undefined;
  if (enableFaultInjection) {
    const rawHeader = req.header('x-simulate-down');
    if (rawHeader !== undefined && rawHeader.trim().length > 0) {
      const parsedHeader = simulateDownSchema.safeParse(rawHeader.trim());
      if (!parsedHeader.success) {
        throw new ValidationError('Invalid x-simulate-down header', {
          'x-simulate-down': ['Must be "supplierA" or "supplierB"']
        });
      }
      simulateDown = parsedHeader.data;
    }
  }

  return {
    city: parsedQuery.data.city,
    ...(parsedQuery.data.minPrice !== undefined ? { minPrice: parsedQuery.data.minPrice } : {}),
    ...(parsedQuery.data.maxPrice !== undefined ? { maxPrice: parsedQuery.data.maxPrice } : {}),
    ...(simulateDown !== undefined ? { simulateDown } : {})
  };
}
