import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';

import { ApiError } from '../shared/api-error.js';

type Target = 'body' | 'query' | 'params';

export function validate(target: Target, schema: ZodType): RequestHandler {
  return (request, _response, next) => {
    const result = schema.safeParse(request[target]);
    if (!result.success) {
      next(ApiError.badRequest('Request validation failed', result.error.flatten()));
      return;
    }

    Object.defineProperty(request, target, {
      configurable: true,
      enumerable: true,
      writable: true,
      value: result.data,
    });
    next();
  };
}
