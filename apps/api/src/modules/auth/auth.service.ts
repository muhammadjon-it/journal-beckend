import { createHash, randomUUID } from 'node:crypto';

import type { Prisma } from '@prisma/client';
import { compare, hash } from 'bcryptjs';
import jwt from 'jsonwebtoken';

import { env } from '../../config/env.js';
import { prisma } from '../../database/prisma.js';
import { assertCanDelegate, assertBranchAccess } from '../../middleware/authorization.js';
import type { AuthContext } from '../../middleware/authentication.js';
import { ApiError } from '../../shared/api-error.js';
import { writeAudit } from '../../shared/audit.js';
import type { CreateUserInput, LoginInput } from './auth.schemas.js';

const ISSUER = 'journal-api';
const AUDIENCE = 'journal-clients';
const HASH_ROUNDS = 12;

interface RefreshPayload extends jwt.JwtPayload {
  sub: string;
  type: 'refresh';
  familyId: string;
}

export interface RequestMetadata {
  ipAddress?: string;
  userAgent?: string;
  sessionName?: string;
}

const refreshHash = (token: string): string => createHash('sha256').update(token).digest('hex');

export const hashPassword = (password: string): Promise<string> => hash(password, HASH_ROUNDS);

const accessToken = (userId: string, familyId: string): string =>
  jwt.sign({ type: 'access', sid: familyId }, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    subject: userId,
    jwtid: randomUUID(),
    issuer: ISSUER,
    audience: AUDIENCE,
    expiresIn: env.JWT_ACCESS_TTL as jwt.SignOptions['expiresIn'],
  });

const buildRefreshToken = (userId: string, familyId: string) => {
  const id = randomUUID();
  const expiresAt = new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 86_400_000);
  const token = jwt.sign({ type: 'refresh', familyId }, env.JWT_REFRESH_SECRET, {
    algorithm: 'HS256',
    subject: userId,
    jwtid: id,
    issuer: ISSUER,
    audience: AUDIENCE,
    expiresIn: `${env.JWT_REFRESH_TTL_DAYS}d` as jwt.SignOptions['expiresIn'],
  });
  return { id, familyId, token, tokenHash: refreshHash(token), expiresAt };
};

const verifyRefreshToken = (token: string): RefreshPayload => {
  let payload: string | jwt.JwtPayload;
  try {
    payload = jwt.verify(token, env.JWT_REFRESH_SECRET, {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: AUDIENCE,
    });
  } catch {
    throw ApiError.unauthorized('Refresh token is invalid or expired');
  }
  if (
    typeof payload === 'string' ||
    payload.type !== 'refresh' ||
    typeof payload.sub !== 'string' ||
    typeof payload.jti !== 'string' ||
    typeof payload.familyId !== 'string'
  ) {
    throw ApiError.unauthorized('Refresh token payload is invalid');
  }
  return payload as RefreshPayload;
};

export const publicUserSelect = {
  id: true,
  email: true,
  status: true,
  mustChangePassword: true,
  lastLoginAt: true,
  employee: {
    select: {
      id: true,
      employeeNo: true,
      firstName: true,
      lastName: true,
      branchId: true,
      position: true,
      workMode: true,
      status: true,
    },
  },
  userRoles: {
    select: { branchId: true, role: { select: { code: true, name: true } } },
  },
} satisfies Prisma.UserSelect;

const refreshData = (
  refresh: ReturnType<typeof buildRefreshToken>,
  userId: string,
  metadata: RequestMetadata,
): Prisma.RefreshTokenUncheckedCreateInput => ({
  id: refresh.id,
  userId,
  familyId: refresh.familyId,
  tokenHash: refresh.tokenHash,
  expiresAt: refresh.expiresAt,
  ...(metadata.ipAddress === undefined ? {} : { ipAddress: metadata.ipAddress }),
  ...(metadata.userAgent === undefined ? {} : { userAgent: metadata.userAgent }),
  ...(metadata.sessionName === undefined ? {} : { name: metadata.sessionName }),
});

const auditAuthentication = async (
  action: string,
  entityId: string,
  actorId: string | null,
  metadata: RequestMetadata,
  reason?: string,
): Promise<void> => {
  await prisma.$transaction(async (transaction) => {
    await writeAudit(transaction, {
      actorId,
      action,
      entityType: 'Authentication',
      entityId,
      ...(reason === undefined ? {} : { reason }),
      after: {
        ...(metadata.ipAddress === undefined ? {} : { ipAddress: metadata.ipAddress }),
        ...(metadata.userAgent === undefined ? {} : { userAgent: metadata.userAgent }),
      },
    });
  });
};

export async function login(input: LoginInput, metadata: RequestMetadata) {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: { ...publicUserSelect, passwordHash: true },
  });
  if (!user || !(await compare(input.password, user.passwordHash))) {
    await auditAuthentication('LOGIN_FAILED', input.email, null, metadata, 'Invalid credentials');
    throw ApiError.unauthorized('Email or password is incorrect');
  }
  if (user.status !== 'ACTIVE') {
    await auditAuthentication('LOGIN_BLOCKED', user.id, user.id, metadata, `Status: ${user.status}`);
    throw ApiError.unauthorized('Account is not active');
  }

  const now = new Date();
  const familyId = randomUUID();
  const refresh = buildRefreshToken(user.id, familyId);
  await prisma.$transaction(async (transaction) => {
    await transaction.refreshToken.create({ data: refreshData(refresh, user.id, metadata) });
    await transaction.user.update({ where: { id: user.id }, data: { lastLoginAt: now } });
    await writeAudit(transaction, {
      actorId: user.id,
      action: 'LOGIN_SUCCEEDED',
      entityType: 'Authentication',
      entityId: familyId,
      after: { ipAddress: metadata.ipAddress ?? null, userAgent: metadata.userAgent ?? null },
    });
  });

  const { passwordHash: _passwordHash, ...safeUser } = user;
  return {
    user: { ...safeUser, lastLoginAt: now },
    accessToken: accessToken(user.id, familyId),
    refreshToken: refresh.token,
  };
}

export async function rotateRefreshToken(rawToken: string, metadata: RequestMetadata) {
  const payload = verifyRefreshToken(rawToken);
  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash: refreshHash(rawToken) },
    include: { user: { select: { status: true } } },
  });
  const now = new Date();
  if (
    !stored ||
    stored.id !== payload.jti ||
    stored.familyId !== payload.familyId ||
    stored.revokedAt !== null ||
    stored.expiresAt <= now
  ) {
    await prisma.refreshToken.updateMany({
      where: { familyId: payload.familyId, revokedAt: null },
      data: { revokedAt: now },
    });
    await auditAuthentication(
      'REFRESH_REUSE_DETECTED',
      payload.familyId,
      stored?.userId ?? null,
      metadata,
      'Token family revoked',
    );
    throw ApiError.unauthorized('Refresh token reuse was detected; this session was revoked');
  }
  if (stored.user.status !== 'ACTIVE') throw ApiError.unauthorized('Account is not active');

  const replacement = buildRefreshToken(stored.userId, stored.familyId);
  const rotated = await prisma.$transaction(async (transaction) => {
    const update = await transaction.refreshToken.updateMany({
      where: { id: stored.id, revokedAt: null },
      data: { revokedAt: now, lastUsedAt: now },
    });
    if (update.count !== 1) return false;
    await transaction.refreshToken.create({
      data: refreshData(replacement, stored.userId, {
        ...metadata,
        sessionName: stored.name ?? metadata.sessionName,
      }),
    });
    await writeAudit(transaction, {
      actorId: stored.userId,
      action: 'SESSION_REFRESHED',
      entityType: 'Authentication',
      entityId: stored.familyId,
    });
    return true;
  });
  if (!rotated) {
    await prisma.refreshToken.updateMany({
      where: { familyId: stored.familyId, revokedAt: null },
      data: { revokedAt: now },
    });
    throw ApiError.unauthorized('Concurrent refresh or token reuse detected; session revoked');
  }

  return {
    accessToken: accessToken(stored.userId, stored.familyId),
    refreshToken: replacement.token,
  };
}

export async function logout(rawToken: string): Promise<void> {
  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash: refreshHash(rawToken) },
    select: { userId: true, familyId: true },
  });
  if (!stored) return;
  await prisma.$transaction(async (transaction) => {
    await transaction.refreshToken.updateMany({
      where: { userId: stored.userId, familyId: stored.familyId, revokedAt: null },
      data: { revokedAt: new Date(), revokedById: stored.userId },
    });
    await writeAudit(transaction, {
      actorId: stored.userId,
      action: 'LOGOUT',
      entityType: 'Authentication',
      entityId: stored.familyId,
    });
  });
}

export async function getCurrentUser(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: publicUserSelect });
  if (!user) throw ApiError.notFound('User');
  return user;
}

export async function logoutAll(userId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date(), revokedById: userId },
    });
    await writeAudit(tx, { actorId: userId, action: 'LOGOUT_ALL', entityType: 'Authentication', entityId: userId });
  });
}

export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { passwordHash: true },
  });
  if (!user || !(await compare(currentPassword, user.passwordHash))) {
    throw ApiError.badRequest('Current password is incorrect');
  }
  if (await compare(newPassword, user.passwordHash)) {
    throw ApiError.badRequest('New password must differ from the current password');
  }
  const passwordHash = await hashPassword(newPassword);
  await prisma.$transaction(async (transaction) => {
    await transaction.user.update({
      where: { id: userId },
      data: { passwordHash, mustChangePassword: false },
    });
    await transaction.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date(), revokedById: userId },
    });
    await writeAudit(transaction, {
      actorId: userId,
      action: 'PASSWORD_CHANGED',
      entityType: 'User',
      entityId: userId,
    });
  });
}

export async function listSessions(userId: string) {
  const rows = await prisma.refreshToken.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    select: {
      familyId: true,
      name: true,
      ipAddress: true,
      userAgent: true,
      createdAt: true,
      lastUsedAt: true,
      expiresAt: true,
      revokedAt: true,
    },
  });
  const sessions = new Map<string, (typeof rows)[number]>();
  for (const row of rows) if (!sessions.has(row.familyId)) sessions.set(row.familyId, row);
  return [...sessions.values()].map((session) => ({
    ...session,
    active: session.revokedAt === null && session.expiresAt > new Date(),
  }));
}

export async function revokeSession(
  userId: string,
  familyId: string,
  revokedById = userId,
): Promise<void> {
  await prisma.$transaction(async (transaction) => {
    const result = await transaction.refreshToken.updateMany({
      where: { userId, familyId, revokedAt: null },
      data: { revokedAt: new Date(), revokedById },
    });
    if (result.count === 0) throw ApiError.notFound('Active session');
    await writeAudit(transaction, {
      actorId: revokedById,
      action: 'SESSION_REVOKED',
      entityType: 'Authentication',
      entityId: familyId,
    });
  });
}

export async function resetUserPassword(
  actorId: string,
  userId: string,
  temporaryPassword: string,
  reason: string,
  branchId?: string | null,
): Promise<void> {
  const passwordHash = await hashPassword(temporaryPassword);
  await prisma.$transaction(async (transaction) => {
    await transaction.user.update({
      where: { id: userId },
      data: { passwordHash, mustChangePassword: true },
    });
    await transaction.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date(), revokedById: actorId },
    });
    await writeAudit(transaction, {
      actorId,
      branchId: branchId ?? null,
      action: 'PASSWORD_RESET',
      entityType: 'User',
      entityId: userId,
      reason,
    });
  });
}

export async function createUser(input: CreateUserInput, actor: AuthContext) {
  const assignments = [
    ...new Map(
      input.roles.map((assignment) => {
        const branchId = assignment.branchId ?? null;
        return [`${assignment.roleCode}:${branchId ?? 'global'}`, { ...assignment, branchId }];
      }),
    ).values(),
  ];
  const roles = await prisma.role.findMany({
    where: { code: { in: assignments.map((assignment) => assignment.roleCode) } },
    select: {
      id: true,
      code: true,
      permissions: { select: { permission: { select: { code: true } } } },
    },
  });
  if (roles.length !== new Set(assignments.map((assignment) => assignment.roleCode)).size) {
    throw ApiError.badRequest('One or more role codes do not exist');
  }
  const roleByCode = new Map(roles.map((role) => [role.code, role]));
  for (const assignment of assignments) {
    if (assignment.branchId !== null) assertBranchAccess(actor, assignment.branchId);
    if (
      (assignment.roleCode === 'OWNER' || assignment.roleCode === 'GLOBAL_ADMIN') &&
      !actor.roles.includes('OWNER')
    ) {
      throw ApiError.forbidden('Only OWNER can create OWNER or GLOBAL_ADMIN accounts');
    }
    const role = roleByCode.get(assignment.roleCode)!;
    assertCanDelegate(
      actor,
      assignment.branchId,
      role.permissions.map((item) => item.permission.code),
    );
  }

  const passwordHash = await hashPassword(input.password);
  return prisma.$transaction(async (transaction) => {
    const user = await transaction.user.create({
      data: {
        email: input.email,
        passwordHash,
        mustChangePassword: true,
        userRoles: {
          create: assignments.map((assignment) => ({
            roleId: roleByCode.get(assignment.roleCode)!.id,
            branchId: assignment.branchId,
          })),
        },
      },
      select: publicUserSelect,
    });
    await writeAudit(transaction, {
      actorId: actor.userId,
      action: 'USER_CREATED',
      entityType: 'User',
      entityId: user.id,
      after: { email: user.email, roles: assignments },
    });
    return user;
  });
}
