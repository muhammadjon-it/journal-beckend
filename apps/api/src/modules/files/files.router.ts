import { Router } from 'express';
import { z } from 'zod';

import { prisma } from '../../database/prisma.js';
import { authenticate } from '../../middleware/authentication.js';
import { employeeWhereForAuth, hasPermission } from '../../middleware/authorization.js';
import { ApiError } from '../../shared/api-error.js';
import { asyncHandler } from '../../shared/async-handler.js';
import { writeAudit } from '../../shared/audit.js';
import { sendData } from '../../shared/http.js';
import { announcementAudience } from '../announcements/announcements.router.js';
import { readableRules } from '../rules/rules.router.js';

export const filesRouter = Router();
filesRouter.use(authenticate);
const createSchema = z.object({
  name: z.string().trim().min(1).max(180),
  mediaType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'application/pdf', 'text/plain', 'application/octet-stream']),
  base64: z.string().min(4).max(7_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
});
const metadata = { id: true, name: true, mediaType: true, size: true, createdAt: true } as const;

filesRouter.post('/', asyncHandler(async (request, response) => {
  const body = createSchema.parse(request.body);
  const bytes = Buffer.from(body.base64, 'base64');
  if (bytes.length < 1 || bytes.length > 5 * 1024 * 1024 || bytes.toString('base64') !== body.base64) {
    throw ApiError.badRequest('File must use canonical base64 and fit within 5 MiB');
  }
  const userId = request.auth!.userId;
  const saved = await prisma.$transaction(async (tx) => {
    const created = await tx.storedFile.create({
      data: { ownerId: userId, name: body.name, mediaType: body.mediaType, bytes, size: bytes.length },
      select: metadata,
    });
    await writeAudit(tx, { actorId: userId, action: 'UPLOAD_FILE', entityType: 'StoredFile', entityId: created.id,
      after: { mediaType: created.mediaType, size: created.size } });
    return created;
  });
  return sendData(response, saved, 201);
}));

filesRouter.get('/:id', asyncHandler(async (request, response) => {
  const { id } = z.object({ id: z.uuid() }).parse(request.params);
  const auth = request.auth!;
  const file = await prisma.storedFile.findUnique({ where: { id }, select: { ownerId: true } });
  if (!file) throw ApiError.notFound('File');
  const pendingRules = auth.pendingRuleAcceptanceIds.length > 0;
  if (file.ownerId !== auth.userId || pendingRules) {
    const authorizedBranches = (permission: string) =>
      auth.globalAccess && hasPermission(auth, permission, null)
        ? {}
        : { branchId: { in: auth.branchIds.filter((branchId) => hasPermission(auth, permission, branchId)) } };
    const [message, rule, announcement, attachedRequest, evidence] = await Promise.all([
      pendingRules || !hasPermission(auth, 'chat.use') ? null : prisma.message.findFirst({ where: { attachmentId: id, deletedAt: null,
        conversation: { participants: { some: { userId: auth.userId } } } }, select: { id: true } }),
      !hasPermission(auth, 'rules.read') ? null : prisma.ruleSet.findFirst({
        where: { attachmentIds: { has: id }, AND: [readableRules(auth),
          ...(pendingRules ? [{ id: { in: auth.pendingRuleAcceptanceIds } }] : [])] }, select: { id: true },
      }),
      pendingRules ? null : prisma.announcement.findFirst({ where: { archivedAt: null, attachmentIds: { has: id },
        OR: await announcementAudience(auth) }, select: { id: true } }),
      prisma.employeeRequest.findFirst({
        where: { attachmentIds: { has: id }, OR: [
          ...(auth.employeeId && hasPermission(auth, 'requests.read.self') ? [{ employeeId: auth.employeeId }] : []),
          ...(!pendingRules && hasPermission(auth, 'requests.manage') ? [{ employee: employeeWhereForAuth(auth), ...authorizedBranches('requests.manage') }] : []),
        ] }, select: { id: true },
      }),
      prisma.payrollFine.findFirst({
        where: { ledgerEntry: { metadata: { path: ['evidenceAttachmentId'], equals: id } }, OR: [
          ...(auth.employeeId && hasPermission(auth, 'payroll.read.self') ? [{ employeeId: auth.employeeId }] : []),
          ...(!pendingRules && hasPermission(auth, 'payroll.view') ? [{ employee: employeeWhereForAuth(auth), ...authorizedBranches('payroll.view') }] : []),
        ] }, select: { id: true },
      }),
    ]);
    if (!rule && !attachedRequest && !message && !announcement && !evidence) {
      throw ApiError.notFound('File');
    }
  }
  const content = await prisma.storedFile.findUniqueOrThrow({ where: { id }, select: { bytes: true, name: true } });
  response.setHeader('Content-Type', 'application/octet-stream');
  response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(content.name).replaceAll("'", '%27')}`);
  response.setHeader('Cache-Control', 'private, no-store');
  return response.send(Buffer.from(content.bytes));
}));
