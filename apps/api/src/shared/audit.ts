import type { Prisma } from '@prisma/client';

export async function writeAudit(
  tx: Prisma.TransactionClient,
  event: {
    actorId?: string | null;
    branchId?: string | null;
    action: string;
    entityType: string;
    entityId: string;
    reason?: string;
    before?: object;
    after?: object;
  },
) {
  const actor = event.actorId
    ? await tx.user.findUnique({
        where: { id: event.actorId },
        select: { email: true, employee: { select: { firstName: true, lastName: true } } },
      })
    : null;
  const snapshot = (value: object) =>
    JSON.parse(JSON.stringify(value, (key, data: unknown) =>
      /password|token|secret|authorization|cookie/i.test(key) ? undefined : data,
    )) as Prisma.InputJsonValue;
  await tx.auditLog.create({
    data: {
      actorId: event.actorId ?? null,
      actorName: actor?.employee
        ? [actor.employee.firstName, actor.employee.lastName].join(' ')
        : actor?.email ?? 'SYSTEM',
      branchId: event.branchId ?? null,
      action: event.action,
      entityType: event.entityType,
      entityId: event.entityId,
      ...(event.reason === undefined ? {} : { reason: event.reason }),
      ...(event.before === undefined ? {} : { before: snapshot(event.before) }),
      ...(event.after === undefined ? {} : { after: snapshot(event.after) }),
    },
  });
}
