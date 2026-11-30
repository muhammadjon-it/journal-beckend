import { Router } from 'express';

import { prisma } from '../../database/prisma.js';
import { asyncHandler } from '../../shared/async-handler.js';

export const healthRouter = Router();

healthRouter.get('/live', (_request, response) => {
  response.json({ data: { status: 'ok', service: 'journal-api' } });
});

healthRouter.get(
  '/ready',
  asyncHandler(async (_request, response) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      response.json({ data: { status: 'ready', database: 'ok' } });
    } catch {
      response.status(503).json({ data: { status: 'unavailable', database: 'unavailable' } });
    }
  }),
);
