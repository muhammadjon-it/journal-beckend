import type { RequestHandler } from 'express';

import { logger } from '../config/logger.js';
import { prisma } from '../database/prisma.js';

const mutations = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const auditMutations: RequestHandler = (request, response, next) => {
  response.on('finish', () => {
    if (!mutations.has(request.method) || !request.auth || response.statusCode >= 500) return;
    const segments = request.path.split('/').filter(Boolean);
    const body = request.body as Record<string, unknown> | undefined;
    const branchId = typeof body?.branchId === 'string' ? body.branchId : null;
    void prisma.auditLog
      .create({
        data: {
          actorId: request.auth.userId,
          branchId,
          action: `HTTP_${request.method}`,
          entityType: segments[2] ?? segments[0] ?? 'unknown',
          entityId: typeof request.params.id === 'string' ? request.params.id : null,
          metadata: {
            method: request.method,
            path: request.originalUrl.split('?')[0],
            statusCode: response.statusCode,
            requestId: request.requestId,
          },
          ipAddress: request.ip,
          userAgent: request.get('user-agent'),
        },
      })
      .catch((error: unknown) => logger.error({ error }, 'Failed to persist audit event'));
  });
  next();
};
