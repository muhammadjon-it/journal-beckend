import { Router } from 'express';
import { z } from 'zod';

import { prisma } from '../../database/prisma.js';
import { authenticate } from '../../middleware/authentication.js';
import { requirePermissions } from '../../middleware/authorization.js';
import { ApiError } from '../../shared/api-error.js';
import { asyncHandler } from '../../shared/async-handler.js';
import { sendData, sendPage } from '../../shared/http.js';
import { pageMeta, paginationSchema, toPrismaPagination } from '../../shared/pagination.js';

const listSchema = paginationSchema.extend({ unread: z.enum(['true', 'false']).optional() });
const idSchema = z.object({ id: z.string().uuid() });

export const notificationsRouter = Router();

notificationsRouter.use(authenticate, requirePermissions('notifications.read'));

notificationsRouter.get('/unread-count', asyncHandler(async (request, response) => {
  const count = await prisma.notification.count({ where: { userId: request.auth!.userId, readAt: null } });
  return sendData(response, { count });
}));

notificationsRouter.get(
  '/',
  asyncHandler(async (request, response) => {
    const query = listSchema.parse(request.query);
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    const where = {
      userId: auth.userId,
      ...(query.unread === undefined ? {} : query.unread === 'true' ? { readAt: null } : { readAt: { not: null } }),
    };
    const [data, total] = await prisma.$transaction([
      prisma.notification.findMany({
        where,
        orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }],
        ...toPrismaPagination(query.page, query.pageSize),
      }),
      prisma.notification.count({ where }),
    ]);
    return sendPage(response, data, pageMeta(query.page, query.pageSize, total));
  }),
);

notificationsRouter.patch(
  '/read-all',
  asyncHandler(async (request, response) => {
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    const result = await prisma.notification.updateMany({
      where: { userId: auth.userId, readAt: null },
      data: { readAt: new Date() },
    });
    return sendData(response, { updated: result.count });
  }),
);

notificationsRouter.patch(
  '/:id/read',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    const item = await prisma.notification.findFirst({ where: { id, userId: auth.userId } });
    if (!item) throw ApiError.notFound('Notification');
    const updated = await prisma.notification.update({ where: { id }, data: { readAt: new Date() } });
    return sendData(response, updated);
  }),
);
