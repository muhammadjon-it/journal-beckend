import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';

import { env } from '../config/env.js';
import { prisma } from '../database/prisma.js';
import { pendingRules } from '../modules/rules/rules.service.js';
import { ApiError } from '../shared/api-error.js';
import { asyncHandler } from '../shared/async-handler.js';

export interface PermissionScope {
  branchId: string | null;
  roleCode: string | null;
  permissions: string[];
}

export type EmployeeAccessMode = 'GLOBAL' | 'BRANCH' | 'ASSIGNED' | 'SELF';

export interface AuthContext {
  userId: string;
  employeeId: string | null;
  employeeBranchId: string | null;
  roles: string[];
  permissions: string[];
  permissionScopes: PermissionScope[];
  branchIds: string[];
  branchWideBranchIds: string[];
  assignedEmployeeIds: string[];
  employeeAccessMode: EmployeeAccessMode;
  globalAccess: boolean;
  mustChangePassword: boolean;
  pendingRuleAcceptanceIds: string[];
  sessionFamilyId: string;
  tokenId: string;
}

interface AccessTokenPayload extends jwt.JwtPayload {
  sub: string;
  type: 'access';
  sid: string;
  jti: string;
}

const isAccessTokenPayload = (value: string | jwt.JwtPayload): value is AccessTokenPayload =>
  typeof value !== 'string' &&
  typeof value.sub === 'string' &&
  value.type === 'access' &&
  typeof value.sid === 'string' &&
  typeof value.jti === 'string';

const accessModeFor = (roles: string[], globalAccess: boolean): EmployeeAccessMode => {
  if (globalAccess) return 'GLOBAL';
  if (
    roles.some(
      (role) =>
        role === 'GLOBAL_ADMIN' || role === 'BRANCH_MANAGER' || role === 'BRANCH_ADMIN',
    )
  )
    return 'BRANCH';
  if (roles.includes('ASSIGNED_ADMIN')) return 'ASSIGNED';
  return 'SELF';
};

export const authenticate: RequestHandler = asyncHandler(async (request, _response, next) => {
  if (request.auth) {
    next();
    return;
  }

  const authorization = request.header('authorization');
  if (!authorization?.startsWith('Bearer ')) throw ApiError.unauthorized();
  const rawToken = authorization.slice('Bearer '.length).trim();
  if (!rawToken) throw ApiError.unauthorized();

  let decoded: string | jwt.JwtPayload;
  try {
    decoded = jwt.verify(rawToken, env.JWT_ACCESS_SECRET, {
      algorithms: ['HS256'],
      issuer: 'journal-api',
      audience: 'journal-clients',
    });
  } catch {
    throw ApiError.unauthorized('Access token is invalid or expired');
  }
  if (!isAccessTokenPayload(decoded)) throw ApiError.unauthorized('Access token payload is invalid');

  const now = new Date();
  const [user, activeSession] = await prisma.$transaction([
    prisma.user.findUnique({
      where: { id: decoded.sub },
      select: {
        id: true,
        status: true,
        mustChangePassword: true,
        employee: { select: { id: true, branchId: true, status: true } },
        userRoles: {
          select: {
            branchId: true,
            useExplicitPermissions: true,
            role: {
              select: {
                code: true,
                permissions: { select: { permission: { select: { code: true } } } },
              },
            },
          },
        },
        permissionGrants: {
          where: { revokedAt: null },
          select: { branchId: true, permission: { select: { code: true } } },
        },
        employeeAssignments: {
          where: { endsAt: null },
          select: { employeeId: true },
        },
      },
    }),
    prisma.refreshToken.count({
      where: {
        userId: decoded.sub,
        familyId: decoded.sid,
        revokedAt: null,
        expiresAt: { gt: now },
      },
    }),
  ]);

  if (!user || user.status !== 'ACTIVE') throw ApiError.unauthorized('Account is not active');
  if (activeSession === 0) throw ApiError.unauthorized('Session has been revoked or expired');

  const roleScopes: PermissionScope[] = user.userRoles.map((assignment) => ({
    branchId: assignment.branchId,
    roleCode: assignment.role.code,
    permissions: assignment.useExplicitPermissions
      ? []
      : assignment.role.permissions.map((item) => item.permission.code),
  }));
  const directScopes: PermissionScope[] = user.permissionGrants.map((grant) => ({
    branchId: grant.branchId,
    roleCode: null,
    permissions: [grant.permission.code],
  }));
  const permissionScopes = [...roleScopes, ...directScopes];
  const roles = [...new Set(roleScopes.flatMap((scope) => scope.roleCode ?? []))];
  const permissions = [...new Set(permissionScopes.flatMap((scope) => scope.permissions))];
  const branchIds = [
    ...new Set(permissionScopes.flatMap((scope) => (scope.branchId === null ? [] : [scope.branchId]))),
  ];
  const branchWideBranchIds = [
    ...new Set(
      roleScopes.flatMap((scope) =>
        scope.branchId !== null &&
        ['GLOBAL_ADMIN', 'BRANCH_MANAGER', 'BRANCH_ADMIN'].includes(scope.roleCode ?? '')
          ? [scope.branchId]
          : [],
      ),
    ),
  ];
  const globalAccess = roleScopes.some(
    (scope) =>
      scope.branchId === null && (scope.roleCode === 'OWNER' || scope.roleCode === 'GLOBAL_ADMIN'),
  );
  const pendingRuleAcceptanceIds = user.employee
    ? (await pendingRules(user.id, user.employee.branchId)).map((rule) => rule.id)
    : [];

  request.auth = {
    userId: user.id,
    employeeId: user.employee?.id ?? null,
    employeeBranchId: user.employee?.branchId ?? null,
    roles,
    permissions,
    permissionScopes,
    branchIds,
    branchWideBranchIds,
    assignedEmployeeIds: [...new Set(user.employeeAssignments.map((item) => item.employeeId))],
    employeeAccessMode: accessModeFor(roles, globalAccess),
    globalAccess,
    mustChangePassword: user.mustChangePassword,
    pendingRuleAcceptanceIds,
    sessionFamilyId: decoded.sid,
    tokenId: decoded.jti,
  };
  next();
});

const pathStartsWith = (path: string, prefixes: string[]): boolean =>
  prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));

function allowedDuringRuleAcceptance(method: string, path: string): boolean {
  const read = method === 'GET' || method === 'HEAD';
  if (pathStartsWith(path, ['/auth', '/notifications'])) return true;
  if (read && pathStartsWith(path, ['/rules', '/requests', '/files'])) return true;
  if (read && (path === '/payroll/slips' || /^\/payroll\/periods\/[^/]+$/.test(path))) return true;
  if (method !== 'POST') return false;
  return path === '/requests' || path === '/files' ||
    /^\/rules\/[^/]+\/accept$/.test(path) ||
    /^\/requests\/[^/]+\/(comments|cancel)$/.test(path);
}

export const enforceOnboardingGate: RequestHandler = (request, _response, next) => {
  try {
    if (!request.auth) throw ApiError.unauthorized();
    const path = request.path.replace(/\/+$/, '').toLowerCase();
    if (
      request.auth.mustChangePassword &&
      !pathStartsWith(path, ['/auth/change-password', '/auth/me', '/auth/logout'])
    ) {
      throw new ApiError(
        403,
        'PASSWORD_CHANGE_REQUIRED',
        'The temporary password must be changed before using the application',
      );
    }
    if (
      request.auth.pendingRuleAcceptanceIds.length > 0 &&
      !allowedDuringRuleAcceptance(request.method, path)
    ) {
      throw new ApiError(
        403,
        'RULE_ACCEPTANCE_REQUIRED',
        'Active company and branch rules must be accepted before using this endpoint',
        { ruleIds: request.auth.pendingRuleAcceptanceIds },
      );
    }
    next();
  } catch (error) {
    next(error);
  }
};
