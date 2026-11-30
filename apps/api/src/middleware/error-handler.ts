import { Prisma } from '@prisma/client';
import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';

import { logger } from '../config/logger.js';
import { ApiError } from '../shared/api-error.js';

function normalizeError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof ZodError) {
    return ApiError.badRequest('Validation failed', error.flatten());
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') return ApiError.conflict('A record with this value already exists');
    if (error.code === 'P2025') return ApiError.notFound();
    if (error.code === 'P2034') return ApiError.conflict('Concurrent change detected. Retry the request.');
    if (error.code === 'P2003') return ApiError.badRequest('A referenced record does not exist');
  }
  if (error instanceof SyntaxError && 'status' in error && error.status === 400) {
    return ApiError.badRequest('Invalid JSON');
  }
  if (error instanceof Error && 'status' in error && error.status === 413) {
    return new ApiError(413, 'REQUEST_TOO_LARGE', 'Request body exceeds the allowed size');
  }
  return new ApiError(500, 'INTERNAL_ERROR', 'An unexpected error occurred', undefined, false);
}

export const errorHandler: ErrorRequestHandler = (error: unknown, request, response, next) => {
  if (response.headersSent) {
    next(error);
    return;
  }
  const normalized = normalizeError(error);
  const log = normalized.statusCode >= 500 ? logger.error.bind(logger) : logger.warn.bind(logger);
  log(
    {
      errorName: error instanceof Error ? error.name : undefined,
      requestId: request.requestId,
      method: request.method,
      path: request.path,
      userId: request.auth?.userId,
    },
    normalized.message,
  );

  response.status(normalized.statusCode).json({
    error: {
      code: normalized.code,
      message: normalized.message,
      ...(normalized.details === undefined ? {} : { details: normalized.details }),
      requestId: request.requestId,
    },
  });
};
