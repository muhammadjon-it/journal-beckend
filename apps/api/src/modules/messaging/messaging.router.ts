import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';

import { prisma } from '../../database/prisma.js';
import { authenticate } from '../../middleware/authentication.js';
import { requirePermissions } from '../../middleware/authorization.js';
import { ApiError } from '../../shared/api-error.js';
import { asyncHandler } from '../../shared/async-handler.js';
import { writeAudit } from '../../shared/audit.js';
import { sendData, sendPage } from '../../shared/http.js';
import { pageMeta, paginationSchema, toPrismaPagination } from '../../shared/pagination.js';
import { responsibleAdministrators } from '../../shared/responsible-administrators.js';

const conversationSchema = z.object({
  type: z.literal('DIRECT').default('DIRECT'),
  title: z.string().trim().min(1).max(200).nullable().optional(),
  participantIds: z.array(z.string().uuid()).length(1),
});
const messageSchema = z.object({
  body: z.string().trim().max(20_000).default(''),
  attachmentId: z.string().uuid().optional(),
}).refine((value) => Boolean(value.body || value.attachmentId), 'Text or an attachment is required');
const idSchema = z.object({ id: z.string().uuid() });
const messageListSchema = paginationSchema.extend({ before: z.coerce.date().optional() });

const conversationInclude = {
  participants: { include: { user: { select: { id: true, employee: { select: { firstName: true, lastName: true } } } } } },
  messages: { where: { deletedAt: null }, take: 1, orderBy: { createdAt: 'desc' }, include: { sender: { select: { id: true, email: true } } } },
} satisfies Prisma.ConversationInclude;

const staffRoles = new Set(['OWNER', 'GLOBAL_ADMIN', 'BRANCH_MANAGER', 'BRANCH_ADMIN', 'ASSIGNED_ADMIN']);

async function authorizeDirectConversation(tx: Prisma.TransactionClient, participantIds: string[]) {
  const users = await tx.user.findMany({
    where: { id: { in: participantIds }, status: 'ACTIVE' },
    select: {
      id: true, employee: { select: { id: true, branchId: true, isActive: true } },
      userRoles: { select: { branchId: true, useExplicitPermissions: true, role: { select: {
        code: true, permissions: { select: { permission: { select: { code: true } } } },
      } } } },
      permissionGrants: { where: { revokedAt: null }, select: { branchId: true, permission: { select: { code: true } } } },
    },
  });
  const [first, second] = users;
  if (users.length !== 2 || !first || !second) throw ApiError.badRequest('Both participants must have active accounts');
  const chatScope = (user: typeof first) => {
    const chat = (code: string) => code === 'chat.use' || code === '*';
    return new Set([
      ...user.userRoles.filter(({ useExplicitPermissions, role }) => !useExplicitPermissions &&
        role.permissions.some(({ permission }) => chat(permission.code))).map(({ branchId }) => branchId),
      ...user.permissionGrants.filter(({ permission }) => chat(permission.code)).map(({ branchId }) => branchId),
    ]);
  };
  const employees = users.filter((user) => !user.userRoles.some(({ role }) => staffRoles.has(role.code)));
  if (employees.length > 1) throw ApiError.forbidden('Employee-to-employee messaging is unavailable');
  const employeeParty = employees[0];
  if (employeeParty) {
    const administrator = employeeParty.id === first.id ? second : first;
    const employee = employeeParty.employee;
    const scope = chatScope(employeeParty);
    if (!employee?.isActive || (!scope.has(employee.branchId) && !scope.has(null))) {
      throw ApiError.forbidden('The employee is not authorized to use messaging in this branch');
    }
    const eligible = await responsibleAdministrators(tx, { branchId: employee.branchId, employeeId: employee.id }, 'chat.use', administrator.id);
    if (!eligible.length) throw ApiError.forbidden('The administrator is outside the employee scope');
    return employee.branchId;
  }
  const a = chatScope(first);
  const b = chatScope(second);
  if (!a.size || !b.size || (!a.has(null) && !b.has(null) && ![...a].some((scope) => b.has(scope)))) {
    throw ApiError.forbidden('The administrators do not share a messaging scope');
  }
  return null;
}

async function requireParticipant(conversationId: string, userId: string, tx: Prisma.TransactionClient = prisma): Promise<void> {
  const participant = await tx.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
  });
  if (!participant) throw ApiError.forbidden('You are not a participant in this conversation');
}

export const messagingRouter = Router();

messagingRouter.use(authenticate, requirePermissions('chat.use'));

messagingRouter.get(
  '/conversations',
  asyncHandler(async (request, response) => {
    const query = paginationSchema.parse(request.query);
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    const where: Prisma.ConversationWhereInput = { participants: { some: { userId: auth.userId } } };
    const [data, total] = await prisma.$transaction([
      prisma.conversation.findMany({
        where,
        include: conversationInclude,
        orderBy: { updatedAt: 'desc' },
        ...toPrismaPagination(query.page, query.pageSize),
      }),
      prisma.conversation.count({ where }),
    ]);
    const unread = await prisma.message.groupBy({
      by: ['conversationId'],
      where: { conversationId: { in: data.map((row) => row.id) }, deletedAt: null,
        senderId: { not: auth.userId }, receipts: { none: { userId: auth.userId } } },
      _count: { _all: true },
    });
    return sendPage(response, data.map((row) => ({
      ...row, unreadCount: unread.find((count) => count.conversationId === row.id)?._count._all ?? 0,
    })), pageMeta(query.page, query.pageSize, total));
  }),
);

messagingRouter.post(
  '/conversations',
  asyncHandler(async (request, response) => {
    const input = conversationSchema.parse(request.body as unknown);
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    const participantIds = [...new Set([auth.userId, ...input.participantIds])];
    if (participantIds.length !== 2) {
      throw ApiError.badRequest('A direct conversation must have exactly two participants');
    }
    const conversation = await prisma.$transaction(async (tx) => {
      const branchId = await authorizeDirectConversation(tx, participantIds);
      const created = await tx.conversation.create({
        data: {
          type: input.type, branchId, title: input.title,
          participants: { create: participantIds.map((userId) => ({ userId })) },
        },
        include: { participants: true },
      });
      await writeAudit(tx, { actorId: auth.userId, branchId, action: 'CREATE_CONVERSATION',
        entityType: 'Conversation', entityId: created.id, after: { type: created.type, participantCount: participantIds.length } });
      return created;
    }, { isolationLevel: 'Serializable' });
    return sendData(response, conversation, 201);
  }),
);

messagingRouter.get('/conversations/:id', asyncHandler(async (request, response) => {
  const { id } = idSchema.parse(request.params);
  const userId = request.auth!.userId;
  await requireParticipant(id, userId);
  const [conversation, unreadCount] = await prisma.$transaction([
    prisma.conversation.findUniqueOrThrow({ where: { id }, include: conversationInclude }),
    prisma.message.count({ where: { conversationId: id, deletedAt: null,
      senderId: { not: userId }, receipts: { none: { userId } } } }),
  ]);
  return sendData(response, { ...conversation, unreadCount });
}));

messagingRouter.get(
  '/conversations/:id/messages',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const query = messageListSchema.parse(request.query);
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    await requireParticipant(id, auth.userId);
    const where: Prisma.MessageWhereInput = {
      conversationId: id,
      deletedAt: null,
      ...(query.before ? { createdAt: { lt: query.before } } : {}),
    };
    const [data, total] = await prisma.$transaction([
      prisma.message.findMany({
        where,
        include: { sender: { select: { id: true, employee: { select: { firstName: true, lastName: true } } } }, receipts: true },
        orderBy: { createdAt: 'desc' },
        ...toPrismaPagination(query.page, query.pageSize),
      }),
      prisma.message.count({ where }),
    ]);
    return sendPage(response, data.reverse(), pageMeta(query.page, query.pageSize, total));
  }),
);

messagingRouter.post(
  '/conversations/:id/messages',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const input = messageSchema.parse(request.body as unknown);
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    const message = await prisma.$transaction(async (transaction) => {
      await requireParticipant(id, auth.userId, transaction);
      const conversation = await transaction.conversation.findUniqueOrThrow({ where: { id },
        select: { type: true, branchId: true, participants: { select: { userId: true } } } });
      if (conversation.type === 'DIRECT') {
        await authorizeDirectConversation(transaction, conversation.participants.map(({ userId }) => userId));
      }
      if (input.attachmentId && !await transaction.storedFile.findFirst({
        where: { id: input.attachmentId, ownerId: auth.userId }, select: { id: true },
      })) throw ApiError.forbidden('Attachments must belong to the sender');
      const created = await transaction.message.create({
        data: {
          body: input.body,
          type: input.attachmentId ? 'FILE' : 'TEXT',
          conversationId: id,
          senderId: auth.userId,
          attachmentId: input.attachmentId ?? null,
        },
        include: { sender: { select: { id: true, employee: { select: { firstName: true, lastName: true } } } } },
      });
      await transaction.conversation.update({ where: { id }, data: { updatedAt: new Date() } });
      const recipients = await transaction.conversationParticipant.findMany({
        where: { conversationId: id, userId: { not: auth.userId }, muted: false, user: { status: 'ACTIVE' } }, select: { userId: true },
      });
      await transaction.notification.createMany({ data: recipients.map(({ userId }) => ({
        userId, type: 'NEW_MESSAGE', title: 'New message', body: 'A private conversation has a new message.',
        dedupeKey: `message:${created.id}`, data: { conversationId: id, messageId: created.id },
      })) });
      await writeAudit(transaction, { actorId: auth.userId, branchId: conversation.branchId, action: 'SEND_MESSAGE',
        entityType: 'Message', entityId: created.id,
        after: { conversationId: id, type: created.type, hasAttachment: created.attachmentId !== null } });
      return created;
    }, { isolationLevel: 'Serializable' });
    return sendData(response, message, 201);
  }),
);

messagingRouter.post(
  '/conversations/:id/read',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    const read = await prisma.$transaction(async (transaction) => {
      await requireParticipant(id, auth.userId, transaction);
      const unread = await transaction.message.findMany({
        where: { conversationId: id, deletedAt: null, senderId: { not: auth.userId }, receipts: { none: { userId: auth.userId } } },
        select: { id: true },
      });
      if (!unread.length) return 0;
      const result = await transaction.messageReceipt.createMany({
          data: unread.map((message) => ({ messageId: message.id, userId: auth.userId })),
          skipDuplicates: true,
      });
      await transaction.conversationParticipant.update({
        where: { conversationId_userId: { conversationId: id, userId: auth.userId } },
        data: { lastReadAt: new Date() },
      });
      return result.count;
    });
    return sendData(response, { read });
  }),
);
