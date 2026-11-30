import type { Prisma } from '@prisma/client';
import type { Request, RequestHandler } from 'express';

import type { AuthContext } from './authentication.js';
import { ApiError } from '../shared/api-error.js';

export const requireAuthContext = (request: Request): AuthContext => {
  if (!request.auth) throw ApiError.unauthorized();
  return request.auth;
};

export function hasPermission(auth: AuthContext, code: string, branchId?: string | null): boolean {
  return auth.permissionScopes.some(
    (scope) =>
      (scope.permissions.includes(code) || scope.permissions.includes('*')) &&
      (branchId === undefined || scope.branchId === null || scope.branchId === branchId),
  );
}

export function requirePermissions(...codes: string[]): RequestHandler {
  return (request, _response, next) => {
    try {
      const auth = requireAuthContext(request);
      if (!codes.every((code) => hasPermission(auth, code))) {
        throw ApiError.forbidden(`Required permissions: ${codes.join(', ')}`);
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireAnyPermission(...codes: string[]): RequestHandler {
  return (request, _response, next) => {
    try {
      const auth = requireAuthContext(request);
      if (!codes.some((code) => hasPermission(auth, code))) {
        throw ApiError.forbidden(`One of these permissions is required: ${codes.join(', ')}`);
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function assertBranchAccess(
  auth: AuthContext,
  branchId: string,
  permissionCode?: string,
): void {
  if (!auth.globalAccess && !auth.branchIds.includes(branchId)) {
    throw ApiError.forbidden('This account cannot access the requested branch');
  }
  if (permissionCode && !hasPermission(auth, permissionCode, branchId)) {
    throw ApiError.forbidden(`Required branch permission: ${permissionCode}`);
  }
}

export function assertBranchPermission(auth: AuthContext, branchId: string, ...codes: string[]): void {
  assertBranchAccess(auth, branchId);
  if (!codes.every((code) => hasPermission(auth, code, branchId))) {
    throw ApiError.forbidden(`Required branch permissions: ${codes.join(', ')}`);
  }
}

export function canAccessEmployee(
  auth: AuthContext,
  employee: { id: string; branchId: string },
): boolean {
  if (employee.id === auth.employeeId) return true;
  if (auth.globalAccess) return true;
  if (auth.branchWideBranchIds.includes(employee.branchId)) return true;
  return auth.assignedEmployeeIds.includes(employee.id);
}

export function assertEmployeeAccess(
  auth: AuthContext,
  employee: { id: string; branchId: string },
): void {
  if (!canAccessEmployee(auth, employee)) {
    throw ApiError.forbidden('This account cannot access the requested employee');
  }
}

export function employeeWhereForAuth(auth: AuthContext): Prisma.EmployeeWhereInput {
  if (auth.globalAccess) return {};
  const selfIds = auth.employeeId ? [auth.employeeId] : [];
  return {
    OR: [
      ...(auth.branchWideBranchIds.length
        ? [{ branchId: { in: auth.branchWideBranchIds } }]
        : []),
      { id: { in: [...new Set([...auth.assignedEmployeeIds, ...selfIds])] } },
    ],
  };
}

export function assertEmployeePermission(
  auth: AuthContext,
  employee: { id: string; branchId: string },
  ...codes: string[]
): void {
  assertEmployeeAccess(auth, employee);
  if (employee.id === auth.employeeId && codes.every((code) => code.endsWith('.self'))) return;
  if (!codes.every((code) => hasPermission(auth, code, employee.branchId))) {
    throw ApiError.forbidden(`Required employee permissions: ${codes.join(', ')}`);
  }
}

export function requireBranchAccess(
  resolveBranchId: (request: Request) => string | null | undefined,
): RequestHandler {
  return (request, _response, next) => {
    try {
      const branchId = resolveBranchId(request);
      if (!branchId) throw ApiError.badRequest('A branch identifier is required');
      assertBranchAccess(requireAuthContext(request), branchId);
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireScopedPermissions(
  resolveBranchId: (request: Request) => string | null | undefined,
  ...codes: string[]
): RequestHandler {
  return (request, _response, next) => {
    try {
      const branchId = resolveBranchId(request);
      if (!branchId) throw ApiError.badRequest('A branch identifier is required');
      assertBranchPermission(requireAuthContext(request), branchId, ...codes);
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function assertCanDelegate(
  actor: AuthContext,
  branchId: string | null,
  permissionCodes: string[],
): void {
  if (branchId === null && !actor.globalAccess) {
    throw ApiError.forbidden('Only a global administrator can grant global authority');
  }
  if (branchId !== null) assertBranchAccess(actor, branchId);
  const excessive = permissionCodes.filter((code) => !hasPermission(actor, code, branchId));
  if (excessive.length > 0) {
    throw ApiError.forbidden(`Cannot delegate permissions not held by the actor: ${excessive.join(', ')}`);
  }
}
