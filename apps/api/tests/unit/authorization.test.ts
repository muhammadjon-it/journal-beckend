import { describe, expect, it } from 'vitest';

import {
  assertBranchAccess,
  assertCanDelegate,
  canAccessEmployee,
  employeeWhereForAuth,
  hasPermission,
} from '../../src/middleware/authorization.js';
import type { AuthContext } from '../../src/middleware/authentication.js';

const baseAuth = (overrides: Partial<AuthContext> = {}): AuthContext => ({
  userId: 'user-1',
  employeeId: null,
  employeeBranchId: null,
  roles: ['ASSIGNED_ADMIN'],
  permissions: ['employees.view'],
  permissionScopes: [
    { branchId: 'branch-a', roleCode: 'ASSIGNED_ADMIN', permissions: ['employees.view'] },
  ],
  branchIds: ['branch-a'],
  branchWideBranchIds: [],
  assignedEmployeeIds: ['employee-a'],
  employeeAccessMode: 'ASSIGNED',
  globalAccess: false,
  mustChangePassword: false,
  pendingRuleAcceptanceIds: [],
  sessionFamilyId: 'session-1',
  tokenId: 'token-1',
  ...overrides,
});

describe('resource-level authorization', () => {
  it('does not leak a permission from one branch into another branch', () => {
    const auth = baseAuth({ branchIds: ['branch-a', 'branch-b'] });
    expect(hasPermission(auth, 'employees.view', 'branch-a')).toBe(true);
    expect(hasPermission(auth, 'employees.view', 'branch-b')).toBe(false);
  });

  it('allows an assigned administrator only the explicitly assigned employee', () => {
    const auth = baseAuth();
    expect(canAccessEmployee(auth, { id: 'employee-a', branchId: 'branch-a' })).toBe(true);
    expect(canAccessEmployee(auth, { id: 'employee-b', branchId: 'branch-a' })).toBe(false);
  });

  it('keeps mixed branch-wide and assigned scopes independent', () => {
    const auth = baseAuth({
      roles: ['BRANCH_ADMIN', 'ASSIGNED_ADMIN'],
      branchIds: ['branch-a', 'branch-b'],
      branchWideBranchIds: ['branch-a'],
      assignedEmployeeIds: ['employee-b-1'],
      employeeAccessMode: 'BRANCH',
    });
    expect(canAccessEmployee(auth, { id: 'employee-a-2', branchId: 'branch-a' })).toBe(true);
    expect(canAccessEmployee(auth, { id: 'employee-b-1', branchId: 'branch-b' })).toBe(true);
    expect(canAccessEmployee(auth, { id: 'employee-b-2', branchId: 'branch-b' })).toBe(false);
  });

  it('builds a database filter that mirrors mixed scope access', () => {
    const auth = baseAuth({ branchWideBranchIds: ['branch-a'], assignedEmployeeIds: ['employee-b'] });
    expect(employeeWhereForAuth(auth)).toEqual({
      OR: [
        { branchId: { in: ['branch-a'] } },
        { id: { in: ['employee-b'] } },
      ],
    });
  });

  it('rejects unauthorized branch access', () => {
    expect(() => assertBranchAccess(baseAuth(), 'branch-b')).toThrow(/cannot access/i);
  });

  it('prevents delegation of permissions the actor does not possess', () => {
    expect(() =>
      assertCanDelegate(baseAuth(), 'branch-a', ['employees.view', 'payroll.pay']),
    ).toThrow(/cannot delegate/i);
  });
});
