import {
  AttendanceDeviationClass,
  AttendanceStatus,
  LedgerStatus,
  PayrollEntryType,
  PayrollFineStatus,
  PayrollPeriodStatus,
  PayrollSlipStatus,
  TimeCreditStatus,
  TimeDebtStatus,
} from '@prisma/client';

type Schema = Record<string, unknown>;
type Parameter = Record<string, unknown>;
type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

const ref = (name: string): Schema => ({ $ref: `#/components/schemas/${name}` });
const arrayOf = (items: Schema): Schema => ({ type: 'array', items });
const nullable = (schema: Schema): Schema => ({ anyOf: [schema, { type: 'null' }] });
const uuid = { type: 'string', format: 'uuid' };
const date = { type: 'string', format: 'date' };
const dateTime = { type: 'string', format: 'date-time' };
const money = {
  type: 'integer',
  format: 'int32',
  minimum: 0,
  description: 'Integer minor currency units (diram/cents).',
};
const signedMoney = {
  type: 'integer',
  format: 'int32',
  description: 'Signed integer minor currency units (diram/cents).',
};
const minutes = { type: 'integer', format: 'int32', minimum: 0, description: 'Whole minutes.' };
const unsignedInt = { type: 'integer', minimum: 0 };
const attendanceStatus = { type: 'string', enum: Object.values(AttendanceStatus) };
const deviationClass = { type: 'string', enum: Object.values(AttendanceDeviationClass) };
const arbitraryJson = { type: ['object', 'array', 'string', 'number', 'boolean', 'null'] };
const textValue = { type: 'string' };
const bool = { type: 'boolean' };
const enumSchema = (values: Record<string, string>) => ({
  type: 'string',
  enum: Object.values(values),
});
const lateFineKind = { type: 'string', enum: ['LATE', 'MANUAL', 'ABSENCE', 'UNPAID_LEAVE'] };
const requestKinds = {
  type: 'string',
  enum: [
    'ATTENDANCE_CORRECTION',
    'FINE_DISPUTE',
    'SALARY_DISPUTE',
    'BALANCE_DISPUTE',
    'ADVANCE_REQUEST',
    'DAY_OFF_REQUEST',
    'LEAVE_REQUEST',
    'SHIFT_CHANGE',
    'OTHER',
  ],
};
const journalFields = {
  entryDate: date,
  title: { type: 'string', minLength: 1, maxLength: 200 },
  body: { type: 'string', minLength: 1, maxLength: 50000 },
  workStartAt: nullable(dateTime),
  workEndAt: nullable(dateTime),
  completedAt: nullable(dateTime),
  tasks: nullable({
    type: 'array',
    maxItems: 100,
    items: { type: 'string', minLength: 1, maxLength: 500 },
  }),
  goals: nullable({
    type: 'array',
    maxItems: 100,
    items: { type: 'string', minLength: 1, maxLength: 500 },
  }),
  progress: nullable({ type: 'string', maxLength: 20000 }),
  notes: nullable({ type: 'string', maxLength: 50000 }),
  results: nullable({ type: 'string', maxLength: 20000 }),
  tags: { type: 'array', maxItems: 20, items: { type: 'string', minLength: 1, maxLength: 50 } },
  attachments: nullable({
    type: 'array',
    maxItems: 20,
    items: { type: 'object', additionalProperties: true },
  }),
};

const objectSchema = (
  properties: Record<string, Schema>,
  required: string[] = [],
  additionalProperties = false,
): Schema => ({
  type: 'object',
  properties,
  ...(required.length ? { required } : {}),
  additionalProperties,
});

const entitySchema = (properties: Record<string, Schema>, required: string[] = ['id']): Schema =>
  objectSchema(
    { id: uuid, ...properties, createdAt: dateTime, updatedAt: dateTime },
    required,
    true,
  );

const dataEnvelope = (data: Schema): Schema => objectSchema({ data }, ['data']);
const pageEnvelope = (item: Schema): Schema =>
  objectSchema({ data: arrayOf(item), meta: ref('PageMeta') }, ['data', 'meta']);
const query = (
  name: string,
  schema: Schema,
  required = false,
  description?: string,
): Parameter => ({ name, in: 'query', required, schema, ...(description ? { description } : {}) });
const path = (name: string, schema: Schema = uuid, description?: string): Parameter => ({
  name,
  in: 'path',
  required: true,
  schema,
  ...(description ? { description } : {}),
});
const pagination: Parameter[] = [
  query('page', { type: 'integer', minimum: 1, default: 1 }),
  query('pageSize', { type: 'integer', minimum: 1, maximum: 100, default: 20 }),
];
const jsonBody = (schema: Schema, required: boolean, description?: string) => ({
  required,
  ...(description ? { description } : {}),
  content: { 'application/json': { schema } },
});
const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: ref('ErrorResponse') } },
});
const commonErrors = {
  '400': errorResponse('Invalid path, query, or request body data.'),
  '401': errorResponse('Authentication is missing, expired, or revoked.'),
  '403': errorResponse(
    'The account lacks the required permission, branch scope, or resource scope.',
  ),
  '404': errorResponse(
    'The requested resource was not found or is intentionally hidden from this account.',
  ),
  '409': errorResponse(
    'The request conflicts with lifecycle, locking, uniqueness, or idempotency state.',
  ),
  '429': {
    description: 'Rate limit exceeded.',
    headers: {
      'Retry-After': {
        schema: { type: 'integer', minimum: 0 },
        description: 'Seconds before a retry.',
      },
    },
    content: {
      'text/html': {
        schema: { type: 'string', examples: ['Too many requests, please try again later.'] },
      },
    },
  },
  '500': errorResponse('An unexpected error occurred.'),
};
const jsonResponse = (description: string, schema: Schema) => ({
  description,
  content: { 'application/json': { schema } },
});

interface OperationOptions {
  operationId: string;
  tags: string[];
  summary: string;
  description?: string;
  parameters?: Parameter[];
  body?: Schema;
  bodyRequired?: boolean;
  bodyDescription?: string;
  successCode?: '200' | '201' | '204';
  successDescription?: string;
  response?: Schema;
  responses?: Record<string, unknown>;
  public?: boolean;
  serverRoot?: boolean;
}

const operation = (options: OperationOptions) => {
  const successCode = options.successCode ?? '200';
  const success =
    successCode === '204'
      ? { description: options.successDescription ?? 'Operation completed with no response body.' }
      : (options.responses?.[successCode] ??
        jsonResponse(options.successDescription ?? 'Operation completed.', options.response!));
  if (successCode !== '204' && !options.response && !options.responses?.[successCode]) {
    throw new Error(`${options.operationId}: a success response schema is required`);
  }
  return {
    operationId: options.operationId,
    tags: options.tags,
    summary: options.summary,
    ...(options.description ? { description: options.description } : {}),
    ...(options.public ? { security: [] } : {}),
    ...(options.serverRoot ? { servers: [{ url: '/' }] } : {}),
    ...(options.parameters?.length ? { parameters: options.parameters } : {}),
    ...(options.body
      ? {
          requestBody: jsonBody(
            options.body,
            options.bodyRequired ?? true,
            options.bodyDescription,
          ),
        }
      : {}),
    responses: {
      [successCode]: success,
      ...commonErrors,
      ...(options.body ? { '413': errorResponse('Request body exceeds the allowed size.') } : {}),
      ...(options.responses ?? {}),
    },
  };
};

const schemas: Record<string, Schema> = {
  ErrorResponse: objectSchema(
    {
      error: objectSchema(
        {
          code: { type: 'string', examples: ['FORBIDDEN'] },
          message: { type: 'string' },
          requestId: { type: 'string' },
          details: arbitraryJson,
        },
        ['code', 'message', 'requestId'],
      ),
    },
    ['error'],
  ),
  PageMeta: objectSchema(
    {
      page: { type: 'integer', minimum: 1 },
      pageSize: { type: 'integer', minimum: 1 },
      total: { type: 'integer', minimum: 0 },
      totalPages: { type: 'integer', minimum: 0 },
    },
    ['page', 'pageSize', 'total', 'totalPages'],
  ),
  ReasonRequest: objectSchema({ reason: { type: 'string', minLength: 3, maxLength: 2000 } }, [
    'reason',
  ]),
  RefreshTokenRequest: objectSchema(
    { refreshToken: { type: 'string', minLength: 20, maxLength: 4096 } },
    ['refreshToken'],
  ),
  LoginRequest: objectSchema(
    {
      email: { type: 'string', format: 'email', maxLength: 320 },
      password: { type: 'string', format: 'password', minLength: 1, maxLength: 128 },
    },
    ['email', 'password'],
  ),
  ChangePasswordRequest: objectSchema(
    {
      currentPassword: { type: 'string', format: 'password', minLength: 1, maxLength: 128 },
      newPassword: {
        type: 'string',
        format: 'password',
        minLength: 12,
        maxLength: 128,
        description: 'Must contain lowercase, uppercase, numeric, and special characters.',
      },
    },
    ['currentPassword', 'newPassword'],
  ),
  User: entitySchema(
    {
      email: { type: 'string', format: 'email' },
      status: {
        type: 'string',
        enum: ['ACTIVE', 'INVITED', 'BLOCKED', 'SUSPENDED', 'ARCHIVED', 'DISABLED'],
      },
      mustChangePassword: bool,
      lastLoginAt: nullable(dateTime),
      employee: nullable(ref('EmployeeIdentity')),
      userRoles: arrayOf(ref('RoleAssignment')),
      permissionGrants: arrayOf(ref('PermissionGrantSummary')),
      employeeAssignments: arrayOf(ref('EmployeeAdminScope')),
    },
    ['id', 'email', 'status', 'mustChangePassword', 'lastLoginAt', 'employee', 'userRoles'],
  ),
  EmployeeIdentity: objectSchema(
    {
      id: uuid,
      employeeNo: { type: 'string' },
      firstName: { type: 'string' },
      lastName: { type: 'string' },
      branchId: uuid,
      position: { type: 'string' },
      workMode: { type: 'string' },
      status: { type: 'string' },
    },
    ['id', 'firstName', 'lastName'],
  ),
  UserIdentity: objectSchema(
    {
      id: uuid,
      email: { type: 'string', format: 'email' },
      employee: nullable(
        objectSchema({ id: uuid, firstName: textValue, lastName: textValue }, [
          'firstName',
          'lastName',
        ]),
      ),
    },
    ['id'],
  ),
  Permission: objectSchema(
    { id: uuid, code: { type: 'string' }, description: nullable({ type: 'string' }) },
    ['id', 'code', 'description'],
  ),
  RoleAssignment: objectSchema(
    {
      id: uuid,
      branchId: nullable(uuid),
      useExplicitPermissions: bool,
      role: objectSchema({ code: { type: 'string' }, name: { type: 'string' } }, ['code', 'name']),
    },
    ['branchId', 'role'],
  ),
  PermissionGrantSummary: objectSchema(
    { branchId: nullable(uuid), permission: objectSchema({ code: { type: 'string' } }, ['code']) },
    ['branchId', 'permission'],
  ),
  EmployeeAdminScope: objectSchema({ branchId: uuid, employeeId: uuid }, [
    'branchId',
    'employeeId',
  ]),
  EmployeeAdminAssignment: entitySchema(
    {
      employeeId: uuid,
      adminUserId: uuid,
      branchId: uuid,
      assignedById: uuid,
      endedById: nullable(uuid),
      startsAt: dateTime,
      endsAt: nullable(dateTime),
      reason: nullable({ type: 'string' }),
      administrator: ref('UserIdentity'),
      employee: ref('EmployeeIdentity'),
    },
    ['id', 'employeeId', 'adminUserId', 'branchId', 'assignedById', 'startsAt'],
  ),
  Session: objectSchema(
    {
      familyId: uuid,
      name: nullable({ type: 'string' }),
      ipAddress: nullable({ type: 'string' }),
      userAgent: nullable({ type: 'string' }),
      createdAt: dateTime,
      lastUsedAt: nullable(dateTime),
      expiresAt: dateTime,
      revokedAt: nullable(dateTime),
      active: { type: 'boolean' },
    },
    ['familyId', 'createdAt', 'expiresAt', 'active'],
  ),
  TokenPair: objectSchema(
    {
      accessToken: { type: 'string', description: 'Short-lived JWT access token.' },
      refreshToken: { type: 'string', description: 'Rotating refresh token.' },
      user: ref('User'),
    },
    ['accessToken', 'refreshToken'],
  ),
  LoginResult: {
    ...objectSchema({ accessToken: textValue, refreshToken: textValue, user: ref('User') }, [
      'accessToken',
      'refreshToken',
      'user',
    ]),
  },
  Branch: entitySchema(
    {
      code: { type: 'string', maxLength: 40 },
      name: { type: 'string', maxLength: 160 },
      timezone: textValue,
      address: nullable(textValue),
      managerId: nullable(uuid),
      isActive: bool,
      status: { type: 'string', enum: ['ACTIVE', 'ARCHIVED'] },
      archivedAt: nullable(dateTime),
      archivedById: nullable(uuid),
      settings: arbitraryJson,
      manager: nullable(ref('UserIdentity')),
      _count: objectSchema(
        { employees: unsignedInt, schedules: unsignedInt, userRoles: unsignedInt },
        ['employees', 'schedules', 'userRoles'],
      ),
    },
    ['id', 'code', 'name', 'timezone', 'isActive', 'status'],
  ),
  BranchCreateRequest: objectSchema(
    {
      code: { type: 'string', minLength: 2, maxLength: 40 },
      name: { type: 'string', minLength: 2, maxLength: 160 },
      timezone: { type: 'string', minLength: 3, maxLength: 80, default: 'Asia/Dushanbe' },
      address: nullable({ type: 'string', maxLength: 1000 }),
      managerId: nullable(uuid),
      settings: nullable({ type: 'object', additionalProperties: true }),
    },
    ['code', 'name'],
  ),
  BranchUpdateRequest: objectSchema({
    name: { type: 'string', minLength: 2, maxLength: 160 },
    timezone: { type: 'string', minLength: 3, maxLength: 80 },
    address: nullable({ type: 'string', maxLength: 1000 }),
    managerId: nullable(uuid),
    settings: nullable({ type: 'object', additionalProperties: true }),
  }),
  BranchArchiveRequest: objectSchema(
    {
      reason: { type: 'string', minLength: 3, maxLength: 1000 },
      confirmActiveEmployees: { type: 'boolean', default: false },
    },
    ['reason'],
  ),
  AuthorityRequest: objectSchema(
    {
      roleCode: {
        type: 'string',
        enum: ['OWNER', 'GLOBAL_ADMIN', 'BRANCH_MANAGER', 'BRANCH_ADMIN', 'ASSIGNED_ADMIN'],
      },
      branchIds: { type: 'array', maxItems: 100, items: uuid },
      global: { type: 'boolean', default: false },
      permissionCodes: {
        type: 'array',
        maxItems: 100,
        items: { type: 'string', minLength: 1, maxLength: 120 },
      },
      useExplicitPermissions: {
        type: 'boolean',
        default: false,
        description:
          'True makes permissionCodes the allowlist and requires permissions.manage. False retains role defaults and adds the listed grants.',
      },
      employeeIds: { type: 'array', maxItems: 500, items: uuid },
      reason: { type: 'string', minLength: 3, maxLength: 1000 },
    },
    ['roleCode', 'reason'],
  ),
  AdministratorCreateRequest: objectSchema(
    {
      email: { type: 'string', format: 'email', maxLength: 320 },
      temporaryPassword: { type: 'string', format: 'password', minLength: 12, maxLength: 128 },
      roleCode: {
        type: 'string',
        enum: ['OWNER', 'GLOBAL_ADMIN', 'BRANCH_MANAGER', 'BRANCH_ADMIN', 'ASSIGNED_ADMIN'],
      },
      branchIds: { type: 'array', maxItems: 100, items: uuid },
      global: { type: 'boolean', default: false },
      permissionCodes: {
        type: 'array',
        maxItems: 100,
        items: { type: 'string', minLength: 1, maxLength: 120 },
      },
      useExplicitPermissions: {
        type: 'boolean',
        default: false,
        description: 'True makes permissionCodes the allowlist and requires permissions.manage.',
      },
      employeeIds: { type: 'array', maxItems: 500, items: uuid },
      reason: { type: 'string', minLength: 3, maxLength: 1000 },
    },
    ['email', 'temporaryPassword', 'roleCode', 'reason'],
  ),
  AdministratorUpdateRequest: objectSchema(
    {
      email: { type: 'string', format: 'email', maxLength: 320 },
      reason: { type: 'string', minLength: 3, maxLength: 1000 },
    },
    ['email', 'reason'],
  ),
  AdministratorEmployeeAssignmentRequest: objectSchema(
    { employeeIds: arrayOf(uuid), reason: { type: 'string', minLength: 3, maxLength: 1000 } },
    ['employeeIds', 'reason'],
  ),
  ResetPasswordRequest: objectSchema(
    {
      temporaryPassword: { type: 'string', format: 'password', minLength: 12, maxLength: 128 },
      reason: { type: 'string', minLength: 3, maxLength: 1000 },
    },
    ['temporaryPassword', 'reason'],
  ),
  Employee: entitySchema(
    {
      employeeNo: textValue,
      userId: nullable(uuid),
      branchId: uuid,
      managerId: nullable(uuid),
      firstName: textValue,
      lastName: textValue,
      middleName: nullable(textValue),
      avatarUrl: nullable({ type: 'string', format: 'uri' }),
      phone: nullable(textValue),
      position: textValue,
      employmentType: { type: 'string', enum: ['FULL_TIME', 'PART_TIME', 'CONTRACTOR', 'INTERN'] },
      workMode: { type: 'string', enum: ['STANDARD', 'CARGO'] },
      status: { type: 'string', enum: ['ACTIVE', 'BLOCKED', 'SUSPENDED', 'ARCHIVED'] },
      isActive: bool,
      baseSalaryCents: money,
      payrollAnchorDay: nullable({ type: 'integer', minimum: 1, maximum: 31 }),
      currency: { type: 'string', minLength: 3, maxLength: 3 },
      hireDate: dateTime,
      terminationDate: nullable(dateTime),
      notes: nullable(textValue),
      lastModifiedById: nullable(uuid),
      archivedAt: nullable(dateTime),
      branch: objectSchema({ id: uuid, code: textValue, name: textValue, status: textValue }, [
        'id',
        'code',
        'name',
        'status',
      ]),
      manager: nullable(ref('EmployeeIdentity')),
      user: nullable(
        objectSchema(
          {
            id: uuid,
            email: { type: 'string', format: 'email' },
            status: textValue,
            mustChangePassword: bool,
          },
          ['id', 'email', 'status', 'mustChangePassword'],
        ),
      ),
      administratorAssignments: arrayOf(
        objectSchema({ administrator: ref('UserIdentity'), startsAt: dateTime }, [
          'administrator',
          'startsAt',
        ]),
      ),
      groupMemberships: arrayOf(ref('GroupMembership')),
      scheduleAssignments: arrayOf(ref('ScheduleAssignment')),
    },
    [
      'id',
      'employeeNo',
      'branchId',
      'firstName',
      'lastName',
      'position',
      'employmentType',
      'workMode',
      'status',
      'currency',
    ],
  ),
  EmployeeCreateRequest: objectSchema(
    {
      employeeNo: { type: 'string', minLength: 1, maxLength: 40 },
      account: {
        oneOf: [
          objectSchema(
            {
              mode: { const: 'NEW' },
              email: { type: 'string', format: 'email' },
              temporaryPassword: { type: 'string', format: 'password', minLength: 12 },
            },
            ['mode', 'email', 'temporaryPassword'],
          ),
          objectSchema({ mode: { const: 'EXISTING' }, userId: uuid }, ['mode', 'userId']),
        ],
        discriminator: { propertyName: 'mode' },
      },
      branchId: uuid,
      managerId: nullable(uuid),
      firstName: { type: 'string', minLength: 1, maxLength: 120 },
      lastName: { type: 'string', minLength: 1, maxLength: 120 },
      middleName: nullable({ type: 'string', maxLength: 120 }),
      avatarUrl: nullable({ type: 'string', format: 'uri' }),
      phone: nullable({ type: 'string', maxLength: 40 }),
      position: { type: 'string', minLength: 1, maxLength: 160 },
      notes: nullable({ type: 'string', maxLength: 10000 }),
      employmentType: {
        type: 'string',
        enum: ['FULL_TIME', 'PART_TIME', 'CONTRACTOR', 'INTERN'],
        default: 'FULL_TIME',
      },
      workMode: { type: 'string', enum: ['STANDARD', 'CARGO'], default: 'STANDARD' },
      baseSalaryCents: money,
      currency: { type: 'string', minLength: 3, maxLength: 3, default: 'TJS' },
      hireDate: date,
      payrollAnchorDay: { type: 'integer', minimum: 1, maximum: 31 },
      scheduleId: uuid,
      groupId: uuid,
      administratorIds: arrayOf(uuid),
    },
    [
      'employeeNo',
      'account',
      'branchId',
      'firstName',
      'lastName',
      'position',
      'baseSalaryCents',
      'hireDate',
    ],
  ),
  EmployeeUpdateRequest: objectSchema({
    employeeNo: { type: 'string', minLength: 1, maxLength: 40 },
    managerId: nullable(uuid),
    firstName: { type: 'string', minLength: 1, maxLength: 120 },
    lastName: { type: 'string', minLength: 1, maxLength: 120 },
    middleName: nullable({ type: 'string', maxLength: 120 }),
    avatarUrl: nullable({ type: 'string', format: 'uri' }),
    phone: nullable({ type: 'string', maxLength: 40 }),
    position: { type: 'string', minLength: 1, maxLength: 160 },
    notes: nullable({ type: 'string', maxLength: 10000 }),
    employmentType: { type: 'string', enum: ['FULL_TIME', 'PART_TIME', 'CONTRACTOR', 'INTERN'] },
  }),
  EmployeeArchiveRequest: objectSchema(
    {
      reason: { type: 'string', minLength: 3, maxLength: 1000 },
      terminationDate: date,
      finalSettlementConfirmed: { const: true },
    },
    ['reason', 'terminationDate', 'finalSettlementConfirmed'],
  ),
  EmployeeRestoreRequest: objectSchema(
    {
      reason: { type: 'string', minLength: 3, maxLength: 1000 },
      branchId: uuid,
      hireDate: date,
      baseSalaryCents: money,
      scheduleId: uuid,
    },
    ['reason', 'branchId', 'hireDate', 'baseSalaryCents'],
  ),
  EmployeeTransferRequest: objectSchema(
    {
      reason: { type: 'string', minLength: 3, maxLength: 1000 },
      branchId: uuid,
      effectiveDate: date,
      scheduleId: uuid,
      administratorIds: arrayOf(uuid),
    },
    ['reason', 'branchId', 'effectiveDate'],
  ),
  EmployeeAdministratorsRequest: objectSchema(
    { administratorIds: arrayOf(uuid), reason: { type: 'string', minLength: 3, maxLength: 1000 } },
    ['administratorIds', 'reason'],
  ),
  SalaryChangeRequest: objectSchema(
    {
      amountCents: money,
      currency: { type: 'string', minLength: 3, maxLength: 3, default: 'TJS' },
      effectiveFrom: date,
      applyToCurrentPeriodId: nullable(uuid),
      reason: { type: 'string', minLength: 3 },
    },
    ['amountCents', 'effectiveFrom', 'reason'],
  ),
  SalaryHistory: entitySchema(
    {
      employeeId: uuid,
      amountCents: money,
      currency: { type: 'string' },
      effectiveFrom: dateTime,
      effectiveTo: nullable(dateTime),
      reason: { type: 'string' },
      createdById: uuid,
    },
    [
      'id',
      'employeeId',
      'amountCents',
      'currency',
      'effectiveFrom',
      'effectiveTo',
      'reason',
      'createdById',
      'createdAt',
    ],
  ),
  EmployeeScheduleRequest: objectSchema(
    { scheduleId: uuid, startsOn: date, reason: { type: 'string', minLength: 3 } },
    ['scheduleId', 'startsOn', 'reason'],
  ),
  EmployeeGroup: entitySchema(
    {
      branchId: uuid,
      name: { type: 'string' },
      description: nullable({ type: 'string' }),
      isActive: bool,
      memberships: arrayOf(ref('GroupMembership')),
    },
    ['id', 'branchId', 'name'],
  ),
  GroupWriteRequest: objectSchema(
    {
      branchId: uuid,
      name: { type: 'string', minLength: 1, maxLength: 160 },
      description: nullable({ type: 'string', maxLength: 2000 }),
    },
    ['branchId', 'name'],
  ),
  GroupUpdateRequest: objectSchema({
    name: { type: 'string', minLength: 1, maxLength: 160 },
    description: nullable({ type: 'string', maxLength: 2000 }),
    isActive: { type: 'boolean' },
  }),
  GroupMembershipRequest: objectSchema({ employeeId: uuid, startsOn: date }, [
    'employeeId',
    'startsOn',
  ]),
  GroupMembership: entitySchema(
    {
      employeeId: uuid,
      groupId: uuid,
      startsOn: dateTime,
      endsOn: nullable(dateTime),
      group: objectSchema({ id: uuid, name: textValue, branchId: uuid }, ['id', 'name'], true),
      employee: ref('EmployeeIdentity'),
    },
    ['id', 'employeeId', 'groupId', 'startsOn', 'endsOn', 'createdAt'],
  ),
  ScheduleSegmentInput: objectSchema(
    {
      segmentIndex: { type: 'integer', minimum: 0, maximum: 1 },
      plannedStartMinute: { type: 'integer', minimum: 0, maximum: 1439 },
      plannedEndMinute: { type: 'integer', minimum: 0, maximum: 1439 },
      plannedMinutes: { type: 'integer', minimum: 1, maximum: 1440 },
      graceMinutes: { type: 'integer', minimum: 0, maximum: 180, default: 10 },
    },
    ['segmentIndex', 'plannedStartMinute', 'plannedEndMinute', 'plannedMinutes'],
  ),
  ScheduleDayInput: objectSchema(
    {
      dayIndex: { type: 'integer', minimum: 0, maximum: 30 },
      shiftKind: { type: 'string', enum: ['WORK', 'OFF'], default: 'WORK' },
      segments: arrayOf(ref('ScheduleSegmentInput')),
    },
    ['dayIndex'],
  ),
  ScheduleSegment: objectSchema(
    {
      id: uuid,
      scheduleDayId: uuid,
      segmentIndex: unsignedInt,
      plannedStartMinute: unsignedInt,
      plannedEndMinute: unsignedInt,
      plannedMinutes: minutes,
      graceMinutes: minutes,
    },
    [
      'id',
      'scheduleDayId',
      'segmentIndex',
      'plannedStartMinute',
      'plannedEndMinute',
      'plannedMinutes',
      'graceMinutes',
    ],
  ),
  ScheduleDay: objectSchema(
    {
      id: uuid,
      scheduleId: uuid,
      dayIndex: unsignedInt,
      shiftKind: { type: 'string', enum: ['WORK', 'OFF'] },
      startMinute: nullable(unsignedInt),
      endMinute: nullable(unsignedInt),
      breakMinutes: minutes,
      plannedMinutes: minutes,
      segments: arrayOf(ref('ScheduleSegment')),
    },
    ['id', 'scheduleId', 'dayIndex', 'shiftKind', 'breakMinutes', 'plannedMinutes'],
  ),
  Schedule: entitySchema(
    {
      branchId: uuid,
      code: { type: 'string' },
      name: { type: 'string' },
      workMode: { type: 'string', enum: ['STANDARD', 'CARGO'] },
      timezone: { type: 'string' },
      cycleLengthDays: { type: 'integer', minimum: 1, maximum: 31 },
      version: { type: 'integer', minimum: 1 },
      activeFrom: dateTime,
      activeTo: nullable(dateTime),
      isActive: bool,
      days: arrayOf(ref('ScheduleDay')),
      assignments: arrayOf(ref('ScheduleAssignment')),
      branch: ref('Branch'),
      _count: objectSchema({ assignments: unsignedInt }, ['assignments']),
    },
    [
      'id',
      'branchId',
      'code',
      'name',
      'workMode',
      'timezone',
      'cycleLengthDays',
      'version',
      'activeFrom',
      'isActive',
    ],
  ),
  ScheduleCreateRequest: objectSchema(
    {
      branchId: uuid,
      code: { type: 'string', minLength: 1, maxLength: 60 },
      name: { type: 'string', minLength: 1, maxLength: 160 },
      workMode: { type: 'string', enum: ['STANDARD', 'CARGO'] },
      timezone: { type: 'string', default: 'Asia/Dushanbe' },
      cycleLengthDays: { type: 'integer', minimum: 1, maximum: 31 },
      version: { type: 'integer', minimum: 1, default: 1 },
      activeFrom: date,
      activeTo: nullable(date),
      days: { type: 'array', minItems: 1, maxItems: 31, items: ref('ScheduleDayInput') },
    },
    ['branchId', 'code', 'name', 'workMode', 'cycleLengthDays', 'activeFrom', 'days'],
  ),
  ScheduleAssignment: entitySchema(
    {
      employeeId: uuid,
      scheduleId: uuid,
      startsOn: dateTime,
      endsOn: nullable(dateTime),
      employee: ref('EmployeeIdentity'),
      schedule: {
        anyOf: [
          ref('Schedule'),
          objectSchema(
            {
              id: uuid,
              name: textValue,
              workMode: { type: 'string', enum: ['STANDARD', 'CARGO'] },
              version: unsignedInt,
            },
            ['id', 'name', 'workMode', 'version'],
          ),
        ],
      },
    },
    ['id', 'employeeId', 'scheduleId', 'startsOn'],
  ),
  ScheduleAssignmentRequest: objectSchema(
    { employeeId: uuid, scheduleId: uuid, startsOn: date, endsOn: nullable(date) },
    ['employeeId', 'scheduleId', 'startsOn'],
  ),
  ScheduleVersionRequest: objectSchema(
    {
      activeFrom: date,
      name: { type: 'string', minLength: 1, maxLength: 160 },
      timezone: { type: 'string', minLength: 3, maxLength: 80 },
      cycleLengthDays: { type: 'integer', minimum: 1, maximum: 31 },
      days: { type: 'array', minItems: 1, maxItems: 31, items: ref('ScheduleDayInput') },
      reassignActiveEmployees: { type: 'boolean', default: true },
      reason: { type: 'string', minLength: 3, maxLength: 1000 },
    },
    ['activeFrom', 'reason'],
  ),
  AttendanceSegmentInput: objectSchema(
    {
      segmentIndex: { type: 'integer', minimum: 0, maximum: 2 },
      actualStartAt: nullable(dateTime),
      actualEndAt: nullable(dateTime),
      deviationClass: {
        type: 'string',
        enum: [
          'NONE',
          'PERSONAL_LATE',
          'PERSONAL_ABSENCE',
          'PERSONAL_EARLY_DEPARTURE',
          'APPROVED_PERSONAL_EXTRA',
          'APPROVED_DAY_OFF_WORK',
          'NO_CARGO_REST',
          'CARGO_EARLY_RELEASE_REST',
          'CARGO_HIGH_VOLUME_EXTRA',
          'EXCUSED_LEAVE',
          'UNPAID_LEAVE',
        ],
      },
      extraApproved: { type: 'boolean' },
      reason: nullable({ type: 'string', maxLength: 1000 }),
    },
    ['segmentIndex'],
  ),
  AttendanceWriteRequest: objectSchema(
    {
      employeeId: uuid,
      branchId: uuid,
      workDate: date,
      segments: { type: 'array', maxItems: 2, items: ref('AttendanceSegmentInput') },
      status: { ...attendanceStatus, default: 'PRESENT' },
      statuses: {
        type: 'array',
        minItems: 1,
        maxItems: 8,
        uniqueItems: true,
        items: attendanceStatus,
      },
      note: nullable({ type: 'string', maxLength: 2000 }),
    },
    ['employeeId', 'branchId', 'workDate'],
  ),
  AttendanceUpdateRequest: objectSchema(
    {
      segments: { type: 'array', maxItems: 2, items: ref('AttendanceSegmentInput') },
      status: attendanceStatus,
      statuses: { type: 'array', minItems: 1, maxItems: 8, items: attendanceStatus },
      note: nullable({ type: 'string', maxLength: 2000 }),
      reason: { type: 'string', minLength: 3, maxLength: 1000 },
    },
    ['reason'],
  ),
  AttendanceBulkUpdateRequest: objectSchema(
    {
      records: {
        type: 'array',
        minItems: 1,
        maxItems: 50,
        items: objectSchema(
          {
            id: uuid,
            segments: { type: 'array', maxItems: 2, items: ref('AttendanceSegmentInput') },
            status: attendanceStatus,
            statuses: { type: 'array', minItems: 1, maxItems: 8, items: attendanceStatus },
            note: nullable({ type: 'string', maxLength: 2000 }),
            reason: { type: 'string', minLength: 3, maxLength: 1000 },
          },
          ['id', 'reason'],
        ),
      },
    },
    ['records'],
  ),
  AttendanceBulkApproveRequest: objectSchema(
    {
      ids: { type: 'array', minItems: 1, maxItems: 100, uniqueItems: true, items: uuid },
      reason: { type: 'string', minLength: 3, maxLength: 1000 },
    },
    ['ids', 'reason'],
  ),
  Attendance: entitySchema(
    {
      employeeId: uuid,
      branchId: uuid,
      payrollPeriodId: nullable(uuid),
      workDate: dateTime,
      checkInAt: nullable(dateTime),
      checkOutAt: nullable(dateTime),
      breakMinutes: minutes,
      status: attendanceStatus,
      statuses: arrayOf(attendanceStatus),
      source: { type: 'string', enum: ['WEB', 'MOBILE', 'IMPORT', 'ADMIN', 'SYSTEM'] },
      note: nullable({ type: 'string' }),
      createdById: nullable(uuid),
      modifiedById: nullable(uuid),
      approvedById: nullable(uuid),
      approvedAt: nullable(dateTime),
      lockedAt: nullable(dateTime),
      segments: arrayOf(ref('AttendanceSegment')),
      revisions: arrayOf(ref('AttendanceRevision')),
      calculations: arrayOf(ref('TimeCalculation')),
      employee: objectSchema(
        {
          employeeNo: { type: 'string' },
          firstName: { type: 'string' },
          lastName: { type: 'string' },
        },
        ['employeeNo', 'firstName', 'lastName'],
      ),
    },
    ['id', 'employeeId', 'branchId', 'workDate', 'status', 'source'],
  ),
  AttendanceSegment: entitySchema(
    {
      attendanceId: uuid,
      scheduleSegmentId: nullable(uuid),
      segmentIndex: unsignedInt,
      plannedStartAt: dateTime,
      plannedEndAt: dateTime,
      actualStartAt: nullable(dateTime),
      actualEndAt: nullable(dateTime),
      checkoutKind: { type: 'string', enum: ['NONE', 'ACTUAL', 'INFERRED_SCHEDULED_END'] },
      deviationClass,
      workedMinutes: minutes,
      lateMinutes: minutes,
      earlyDepartureMinutes: minutes,
      extraMinutes: minutes,
      missingMinutes: minutes,
      extraApproved: { type: 'boolean' },
      extraApprovedById: nullable(uuid),
      extraApprovedAt: nullable(dateTime),
      reason: nullable({ type: 'string' }),
    },
    [
      'id',
      'attendanceId',
      'segmentIndex',
      'plannedStartAt',
      'plannedEndAt',
      'checkoutKind',
      'deviationClass',
      'workedMinutes',
      'lateMinutes',
      'earlyDepartureMinutes',
      'extraMinutes',
      'missingMinutes',
      'extraApproved',
    ],
  ),
  AttendanceRevision: entitySchema(
    {
      attendanceId: uuid,
      revisionNumber: unsignedInt,
      before: arbitraryJson,
      after: arbitraryJson,
      reason: { type: 'string' },
      changedById: uuid,
    },
    ['id', 'attendanceId', 'revisionNumber', 'before', 'after', 'reason', 'changedById'],
  ),
  TimeCalculation: entitySchema(
    {
      calculationKey: { type: 'string' },
      employeeId: uuid,
      attendanceId: nullable(uuid),
      workMode: { type: 'string', enum: ['STANDARD', 'CARGO'] },
      periodStart: dateTime,
      periodEnd: dateTime,
      scheduledMinutes: minutes,
      workedMinutes: minutes,
      lateMinutes: minutes,
      earlyLeaveMinutes: minutes,
      overtimeMinutes: minutes,
      deficitMinutes: minutes,
      netMinutes: { type: 'integer' },
      inputHash: { type: 'string' },
      revision: unsignedInt,
      status: { type: 'string', enum: ['DRAFT', 'POSTED', 'SUPERSEDED'] },
    },
    [
      'id',
      'calculationKey',
      'employeeId',
      'workMode',
      'periodStart',
      'periodEnd',
      'revision',
      'status',
    ],
  ),
  HolidayWriteRequest: objectSchema(
    {
      scope: { type: 'string', enum: ['COMPANY', 'BRANCH', 'GROUP', 'EMPLOYEE'] },
      title: { type: 'string', minLength: 1, maxLength: 200 },
      startsOn: date,
      endsOn: date,
      paid: { type: 'boolean', default: true },
      branchId: nullable(uuid),
      groupId: nullable(uuid),
      employeeId: nullable(uuid),
      reason: nullable({ type: 'string', maxLength: 2000 }),
    },
    ['scope', 'title', 'startsOn', 'endsOn'],
  ),
  Holiday: entitySchema(
    {
      scope: { type: 'string', enum: ['COMPANY', 'BRANCH', 'GROUP', 'EMPLOYEE'] },
      title: textValue,
      startsOn: dateTime,
      endsOn: dateTime,
      paid: bool,
      status: { type: 'string', enum: ['DRAFT', 'ACTIVE', 'CANCELLED'] },
      branchId: nullable(uuid),
      groupId: nullable(uuid),
      employeeId: nullable(uuid),
      reason: nullable(textValue),
      createdById: uuid,
    },
    ['id', 'scope', 'title', 'startsOn', 'endsOn', 'paid', 'status'],
  ),
  WeeklyDayOffRequest: objectSchema(
    {
      scope: { type: 'string', enum: ['BRANCH', 'GROUP', 'EMPLOYEE'] },
      weekday: { type: 'integer', minimum: 0, maximum: 6 },
      startsOn: date,
      endsOn: nullable(date),
      branchId: nullable(uuid),
      groupId: nullable(uuid),
      employeeId: nullable(uuid),
      reason: { type: 'string', minLength: 3, maxLength: 2000 },
    },
    ['scope', 'weekday', 'startsOn', 'reason'],
  ),
  WeeklyDayOffEndRequest: objectSchema(
    { endsOn: date, reason: { type: 'string', minLength: 3, maxLength: 2000 } },
    ['endsOn', 'reason'],
  ),
  WeeklyDayOff: entitySchema(
    {
      scope: { type: 'string', enum: ['BRANCH', 'GROUP', 'EMPLOYEE'] },
      weekday: { type: 'integer', minimum: 0, maximum: 6 },
      startsOn: dateTime,
      endsOn: nullable(dateTime),
      branchId: nullable(uuid),
      groupId: nullable(uuid),
      employeeId: nullable(uuid),
      createdById: uuid,
      branch: nullable(
        objectSchema({ id: uuid, code: textValue, name: textValue }, ['id', 'code', 'name']),
      ),
      group: nullable(
        objectSchema({ id: uuid, name: textValue, branchId: uuid }, ['id', 'name', 'branchId']),
      ),
      employee: nullable(ref('EmployeeIdentity')),
    },
    ['id', 'scope', 'weekday', 'startsOn', 'createdById'],
  ),
  PayrollPeriod: entitySchema(
    {
      employeeId: uuid,
      branchId: uuid,
      name: textValue,
      startsOn: dateTime,
      endsOn: dateTime,
      anchorDay: { type: 'integer', minimum: 1, maximum: 31 },
      status: enumSchema(PayrollPeriodStatus),
      currency: textValue,
      payday: nullable(dateTime),
      dueAt: nullable(dateTime),
      lockedAt: nullable(dateTime),
      closedAt: nullable(dateTime),
      closedById: nullable(uuid),
      salaryOverrideId: nullable(uuid),
      employee: ref('Employee'),
      slips: arrayOf(ref('PayrollSlip')),
      settlement: nullable(ref('PayrollSettlement')),
      entries: arrayOf(ref('LedgerEntry')),
      fines: arrayOf(ref('PayrollFine')),
      _count: objectSchema({ entries: unsignedInt, fines: unsignedInt }, ['entries', 'fines']),
    },
    [
      'id',
      'employeeId',
      'branchId',
      'name',
      'startsOn',
      'endsOn',
      'anchorDay',
      'status',
      'currency',
    ],
  ),
  TimeDebt: entitySchema(
    {
      employeeId: uuid,
      branchId: uuid,
      periodId: uuid,
      attendanceSegmentId: nullable(uuid),
      lateFinePolicyId: nullable(uuid),
      financialEntryId: nullable(uuid),
      kind: { type: 'string', enum: ['ABSENCE', 'LATE', 'EARLY_DEPARTURE', 'ORDINARY_MISSING'] },
      occurredAt: dateTime,
      originalMinutes: minutes,
      remainingMinutes: minutes,
      originalAmountCents: money,
      remainingAmountCents: money,
      status: enumSchema(TimeDebtStatus),
      revision: unsignedInt,
      idempotencyKey: textValue,
    },
    ['id', 'employeeId', 'periodId', 'kind', 'originalMinutes', 'remainingMinutes', 'status'],
  ),
  TimeCredit: entitySchema(
    {
      employeeId: uuid,
      branchId: uuid,
      periodId: uuid,
      attendanceSegmentId: nullable(uuid),
      kind: { type: 'string', enum: ['APPROVED_PERSONAL_EXTRA', 'APPROVED_DAY_OFF_WORK'] },
      occurredAt: dateTime,
      originalMinutes: minutes,
      remainingMinutes: minutes,
      status: enumSchema(TimeCreditStatus),
      revision: unsignedInt,
      idempotencyKey: textValue,
    },
    ['id', 'employeeId', 'periodId', 'kind', 'originalMinutes', 'remainingMinutes', 'status'],
  ),
  CompensationAllocation: entitySchema(
    {
      employeeId: uuid,
      branchId: uuid,
      periodId: uuid,
      creditId: uuid,
      debtId: uuid,
      minutes,
      restoredAmountCents: money,
      revision: unsignedInt,
      status: { type: 'string', enum: ['ACTIVE', 'REVERSED'] },
      reversedAt: nullable(dateTime),
      reversalReason: nullable(textValue),
      idempotencyKey: textValue,
    },
    ['id', 'employeeId', 'periodId', 'creditId', 'debtId', 'minutes', 'restoredAmountCents'],
  ),
  CargoOperation: entitySchema(
    {
      employeeId: uuid,
      branchId: uuid,
      periodId: uuid,
      attendanceSegmentId: uuid,
      kind: { type: 'string', enum: ['NO_CARGO_REST', 'EARLY_RELEASE_REST', 'HIGH_VOLUME_EXTRA'] },
      minutes,
      occurredAt: dateTime,
      idempotencyKey: textValue,
      supersededAt: nullable(dateTime),
    },
    [
      'id',
      'employeeId',
      'branchId',
      'periodId',
      'attendanceSegmentId',
      'kind',
      'minutes',
      'occurredAt',
      'idempotencyKey',
    ],
  ),
  PayrollSettlement: entitySchema(
    {
      employeeId: uuid,
      branchId: uuid,
      periodId: uuid,
      ledgerEntryId: nullable(uuid),
      originalBalanceMinutes: { type: 'integer' },
      settledMinutes: minutes,
      recommendedAmountCents: signedMoney,
      actualAmountCents: signedMoney,
      method: { type: 'string', enum: ['AUTO_AMOUNT', 'MANUAL_AMOUNT', 'ZERO_AMOUNT'] },
      reason: textValue,
      createdById: uuid,
    },
    [
      'id',
      'employeeId',
      'periodId',
      'originalBalanceMinutes',
      'settledMinutes',
      'actualAmountCents',
      'method',
    ],
  ),
  TimeBalance: objectSchema(
    {
      period: ref('PayrollPeriod'),
      remainingMinutes: { type: 'integer' },
      summary: ref('TimeBalanceSummary'),
      debts: arrayOf(ref('TimeDebt')),
      credits: arrayOf(ref('TimeCredit')),
      allocations: arrayOf(ref('CompensationAllocation')),
      cargoOperations: arrayOf(ref('CargoOperation')),
      settlement: nullable(ref('PayrollSettlement')),
    },
    [
      'period',
      'remainingMinutes',
      'summary',
      'debts',
      'credits',
      'allocations',
      'cargoOperations',
      'settlement',
    ],
  ),
  TimeBalanceSummary: objectSchema(
    {
      recordedPlannedMinutes: minutes,
      workedMinutes: minutes,
      extraMinutes: minutes,
      missingMinutes: minutes,
      absenceMinutes: minutes,
      lateMinutes: minutes,
      earlyDepartureMinutes: minutes,
      compensatedMinutes: minutes,
      settledMinutes: minutes,
      cargoNoCargoRestMinutes: minutes,
      cargoEarlyReleaseRestMinutes: minutes,
      cargoHighVolumeExtraMinutes: minutes,
    },
    [
      'recordedPlannedMinutes',
      'workedMinutes',
      'extraMinutes',
      'missingMinutes',
      'absenceMinutes',
      'lateMinutes',
      'earlyDepartureMinutes',
      'compensatedMinutes',
      'settledMinutes',
      'cargoNoCargoRestMinutes',
      'cargoEarlyReleaseRestMinutes',
      'cargoHighVolumeExtraMinutes',
    ],
  ),
  CompensationState: objectSchema(
    {
      periodId: uuid,
      debts: arrayOf(ref('TimeDebt')),
      credits: arrayOf(ref('TimeCredit')),
      allocations: arrayOf(ref('CompensationAllocation')),
    },
    ['periodId', 'debts', 'credits', 'allocations'],
  ),
  CompensationAllocationPlanItem: objectSchema(
    {
      creditId: uuid,
      debtId: uuid,
      debtKind: {
        type: 'string',
        enum: ['ABSENCE', 'LATE', 'EARLY_DEPARTURE', 'ORDINARY_MISSING'],
      },
      minutes,
      restoredAmountCents: money,
    },
    ['creditId', 'debtId', 'debtKind', 'minutes', 'restoredAmountCents'],
  ),
  CompensationPlan: objectSchema(
    {
      allocations: arrayOf(ref('CompensationAllocationPlanItem')),
      remainingCredits: { type: 'object', additionalProperties: minutes },
      remainingDebts: {
        type: 'object',
        additionalProperties: objectSchema({ minutes, amountCents: money }, [
          'minutes',
          'amountCents',
        ]),
      },
      totalAllocatedMinutes: minutes,
      totalRestoredAmountCents: money,
    },
    [
      'allocations',
      'remainingCredits',
      'remainingDebts',
      'totalAllocatedMinutes',
      'totalRestoredAmountCents',
    ],
  ),
  CompensationRebuild: objectSchema(
    { plan: ref('CompensationPlan'), idempotentReplay: bool, revision: unsignedInt },
    ['plan', 'idempotentReplay', 'revision'],
  ),
  PayrollGenerateRequest: objectSchema(
    {
      employeeId: uuid,
      startsOn: date,
      anchorDay: { type: 'integer', minimum: 1, maximum: 31 },
      payday: nullable(date),
      dueAt: nullable(date),
    },
    ['employeeId'],
  ),
  PayrollSettlementRequest: objectSchema(
    {
      method: { type: 'string', enum: ['AUTO_AMOUNT', 'MANUAL_AMOUNT', 'ZERO_AMOUNT'] },
      actualAmountCents: nullable(signedMoney),
      reason: { type: 'string', minLength: 3, maxLength: 2000 },
    },
    ['method', 'reason'],
  ),
  PayrollSlip: entitySchema(
    {
      periodId: uuid,
      employeeId: uuid,
      scheduledMinutes: minutes,
      workedMinutes: minutes,
      regularMinutes: minutes,
      overtimeMinutes: minutes,
      deficitMinutes: minutes,
      baseAmountCents: money,
      additionsCents: signedMoney,
      deductionsCents: signedMoney,
      grossAmountCents: signedMoney,
      netAmountCents: signedMoney,
      paidAmountCents: signedMoney,
      remainingPayableCents: signedMoney,
      currency: textValue,
      status: enumSchema(PayrollSlipStatus),
      calculationVersion: unsignedInt,
      inputHash: textValue,
      approvedById: nullable(uuid),
      salaryHistoryId: nullable(uuid),
      approvedAt: nullable(dateTime),
      paidAt: nullable(dateTime),
      period: ref('PayrollPeriod'),
      employee: ref('Employee'),
      entries: arrayOf(ref('LedgerEntry')),
      salaryHistory: nullable(ref('SalaryHistory')),
    },
    [
      'id',
      'periodId',
      'employeeId',
      'baseAmountCents',
      'grossAmountCents',
      'remainingPayableCents',
      'currency',
      'status',
    ],
  ),
  PayrollCalculation: objectSchema(
    {
      baseSalaryCents: money,
      overtimeCompensationCents: money,
      cargoCompensationCents: money,
      postedCreditsCents: signedMoney,
      postedDeductionsCents: signedMoney,
      advancesCents: signedMoney,
      paymentsCents: signedMoney,
      grossPayCents: signedMoney,
      calculatedSalaryCents: signedMoney,
      netPayCents: signedMoney,
      remainingPayableCents: signedMoney,
      informationalDeficitMinutes: minutes,
      ignoredLedgerItemIds: arrayOf(uuid),
    },
    [
      'baseSalaryCents',
      'overtimeCompensationCents',
      'cargoCompensationCents',
      'postedCreditsCents',
      'postedDeductionsCents',
      'advancesCents',
      'paymentsCents',
      'grossPayCents',
      'calculatedSalaryCents',
      'netPayCents',
      'remainingPayableCents',
      'informationalDeficitMinutes',
      'ignoredLedgerItemIds',
    ],
  ),
  LedgerEntryResult: objectSchema({ entry: ref('LedgerEntry'), idempotentReplay: bool }, [
    'entry',
    'idempotentReplay',
  ]),
  PayrollCorrectionRequest: objectSchema(
    {
      targetPeriodId: uuid,
      amountCents: { ...signedMoney, minimum: -2000000000, maximum: 2000000000, not: { const: 0 } },
      effectiveDate: date,
      reason: { type: 'string', minLength: 3, maxLength: 2000 },
      idempotencyKey: { type: 'string', minLength: 8, maxLength: 240 },
    },
    ['targetPeriodId', 'amountCents', 'effectiveDate', 'reason', 'idempotencyKey'],
  ),
  PayrollAdjustmentRequest: objectSchema(
    {
      employeeId: uuid,
      periodId: uuid,
      amountCents: { type: 'integer', minimum: 1 },
      reason: { type: 'string', minLength: 3, maxLength: 2000 },
      effectiveDate: date,
      idempotencyKey: { type: 'string', minLength: 8, maxLength: 240 },
    },
    ['employeeId', 'periodId', 'amountCents', 'reason', 'effectiveDate', 'idempotencyKey'],
  ),
  SalaryHistoryRequest: objectSchema(
    {
      employeeId: uuid,
      amountCents: money,
      effectiveFrom: date,
      reason: { type: 'string', minLength: 3 },
      applyToCurrentPeriodId: nullable(uuid),
    },
    ['employeeId', 'amountCents', 'effectiveFrom', 'reason'],
  ),
  SalaryPaymentRequest: objectSchema(
    {
      slipId: uuid,
      amountCents: { type: 'integer', minimum: 1 },
      effectiveDate: date,
      reason: { type: 'string', minLength: 3 },
      idempotencyKey: { type: 'string', minLength: 8, maxLength: 240 },
    },
    ['slipId', 'amountCents', 'effectiveDate', 'reason', 'idempotencyKey'],
  ),
  ManualFineRequest: objectSchema(
    {
      employeeId: uuid,
      periodId: uuid,
      amountCents: { type: 'integer', minimum: 1 },
      reason: { type: 'string', minLength: 3, maxLength: 2000 },
      incidentDate: date,
      idempotencyKey: { type: 'string', minLength: 8, maxLength: 240 },
      ruleVersionId: nullable(uuid),
      evidenceAttachmentId: nullable(uuid),
    },
    ['employeeId', 'periodId', 'amountCents', 'reason', 'incidentDate', 'idempotencyKey'],
  ),
  FineWaiveRequest: objectSchema(
    {
      amountCents: nullable({ type: 'integer', minimum: 1 }),
      reason: { type: 'string', minLength: 3 },
      idempotencyKey: { type: 'string', minLength: 8, maxLength: 240 },
    },
    ['reason', 'idempotencyKey'],
  ),
  PayrollFine: entitySchema(
    {
      employeeId: uuid,
      branchId: uuid,
      periodId: uuid,
      ledgerEntryId: uuid,
      kind: lateFineKind,
      originalMinutes: nullable(minutes),
      originalAmountCents: money,
      compensatedMinutes: minutes,
      compensatedAmountCents: money,
      waivedAmountCents: money,
      status: enumSchema(PayrollFineStatus),
      reason: textValue,
      incidentDate: dateTime,
      sourceType: textValue,
      sourceId: textValue,
      idempotencyKey: textValue,
      createdById: uuid,
      waivedById: nullable(uuid),
      ledgerEntry: ref('LedgerEntry'),
      employee: ref('Employee'),
      period: ref('PayrollPeriod'),
    },
    [
      'id',
      'employeeId',
      'periodId',
      'kind',
      'originalAmountCents',
      'status',
      'reason',
      'incidentDate',
    ],
  ),
  LedgerWriteRequest: objectSchema(
    {
      employeeId: uuid,
      branchId: uuid,
      periodId: nullable(uuid),
      entryType: {
        type: 'string',
        enum: ['BONUS', 'ADVANCE', 'DEDUCTION', 'REIMBURSEMENT', 'MANUAL_ADJUSTMENT', 'CORRECTION'],
      },
      amountCents: signedMoney,
      currency: { type: 'string', minLength: 3, maxLength: 3, default: 'TJS' },
      effectiveDate: date,
      sourceType: { type: 'string', minLength: 2, maxLength: 80 },
      sourceId: { type: 'string', minLength: 1, maxLength: 120 },
      idempotencyKey: { type: 'string', minLength: 8, maxLength: 240 },
      reason: { type: 'string', maxLength: 2000 },
      memo: nullable({ type: 'string', maxLength: 2000 }),
    },
    [
      'employeeId',
      'branchId',
      'entryType',
      'amountCents',
      'effectiveDate',
      'sourceType',
      'sourceId',
      'idempotencyKey',
    ],
  ),
  LedgerEntry: entitySchema(
    {
      employeeId: uuid,
      branchId: uuid,
      periodId: nullable(uuid),
      slipId: nullable(uuid),
      entryType: enumSchema(PayrollEntryType),
      amountCents: signedMoney,
      currency: textValue,
      effectiveDate: dateTime,
      sourceType: textValue,
      sourceId: textValue,
      idempotencyKey: textValue,
      status: enumSchema(LedgerStatus),
      reason: nullable(textValue),
      memo: nullable(textValue),
      metadata: arbitraryJson,
      createdById: uuid,
      approvedById: nullable(uuid),
      postedAt: nullable(dateTime),
      reversalOfId: nullable(uuid),
      reversalOf: nullable(ref('LedgerEntry')),
      period: nullable(ref('PayrollPeriod')),
      employee: ref('Employee'),
    },
    [
      'id',
      'employeeId',
      'branchId',
      'entryType',
      'amountCents',
      'currency',
      'effectiveDate',
      'status',
    ],
  ),
  RuleWriteRequest: objectSchema(
    {
      branchId: {
        ...nullable(uuid),
        description: 'Omit or send null for a company-wide rule. Company rules require global rule-management authority.',
      },
      scopeKey: { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,36}$', default: 'internal' },
      version: { type: 'string', minLength: 1, maxLength: 40 },
      title: { type: 'string', minLength: 1, maxLength: 200 },
      content: { type: 'object', additionalProperties: true },
      attachmentIds: arrayOf(uuid),
      effectiveFrom: date,
    },
    ['version', 'title', 'content', 'effectiveFrom'],
  ),
  RuleUpdateRequest: objectSchema({
    title: { type: 'string', minLength: 1, maxLength: 200 },
    content: { type: 'object', additionalProperties: true },
    attachmentIds: arrayOf(uuid),
    effectiveFrom: date,
  }),
  Rule: entitySchema(
    {
      branchId: nullable(uuid),
      scopeKey: textValue,
      version: textValue,
      title: textValue,
      content: arbitraryJson,
      attachmentIds: arrayOf(uuid),
      checksum: textValue,
      status: { type: 'string', enum: ['DRAFT', 'PUBLISHED', 'RETIRED'] },
      mandatory: bool,
      effectiveFrom: dateTime,
      publishedAt: nullable(dateTime),
      createdById: uuid,
      _count: objectSchema({ acceptances: unsignedInt }, ['acceptances']),
    },
    [
      'id',
      'branchId',
      'scopeKey',
      'version',
      'title',
      'content',
      'status',
      'mandatory',
      'effectiveFrom',
    ],
  ),
  RuleAcceptance: entitySchema(
    {
      ruleSetId: uuid,
      userId: uuid,
      acceptedAt: dateTime,
      ipAddress: nullable(textValue),
      userAgent: nullable(textValue),
      user: ref('UserIdentity'),
    },
    ['id', 'ruleSetId', 'userId', 'acceptedAt'],
  ),
  EmployeeRequestWrite: objectSchema(
    {
      employeeId: uuid,
      type: {
        type: 'string',
        enum: [
          'ATTENDANCE_CORRECTION',
          'FINE_DISPUTE',
          'SALARY_DISPUTE',
          'BALANCE_DISPUTE',
          'ADVANCE_REQUEST',
          'DAY_OFF_REQUEST',
          'LEAVE_REQUEST',
          'SHIFT_CHANGE',
          'OTHER',
        ],
      },
      subject: { type: 'string', minLength: 1, maxLength: 200 },
      description: { type: 'string', minLength: 1, maxLength: 10000 },
      payload: nullable({ type: 'object', additionalProperties: true }),
      requestedFrom: nullable(date),
      requestedTo: nullable(date),
      requestedMinutes: nullable({ type: 'integer', minimum: 1 }),
      requestedAmountCents: nullable({ type: 'integer', minimum: 1 }),
      assignedToId: nullable(uuid),
      relatedRecordId: uuid,
      attachmentIds: arrayOf(uuid),
    },
    ['type', 'subject', 'description'],
  ),
  EmployeeRequest: entitySchema(
    {
      employeeId: uuid,
      branchId: uuid,
      createdById: uuid,
      type: textValue,
      subject: textValue,
      description: textValue,
      status: {
        type: 'string',
        enum: [
          'DRAFT',
          'PENDING',
          'UNDER_REVIEW',
          'APPROVED',
          'REJECTED',
          'CANCELLED',
          'COMPLETED',
        ],
      },
      payload: arbitraryJson,
      assignedToId: nullable(uuid),
      relatedRecordId: nullable(uuid),
      requestedFrom: nullable(dateTime),
      requestedTo: nullable(dateTime),
      requestedMinutes: nullable(minutes),
      requestedAmountCents: nullable(money),
      resolvedAt: nullable(dateTime),
      attachmentIds: arrayOf(uuid),
      employee: { anyOf: [ref('Employee'), ref('EmployeeIdentity')] },
      assignedTo: nullable(ref('UserIdentity')),
      decisions: arrayOf(ref('RequestDecision')),
      comments: arrayOf(ref('RequestComment')),
      conversation: nullable(objectSchema({ id: uuid, createdAt: dateTime }, ['id', 'createdAt'])),
      _count: objectSchema({ comments: unsignedInt, decisions: unsignedInt }, [
        'comments',
        'decisions',
      ]),
    },
    ['id', 'employeeId', 'branchId', 'type', 'subject', 'description', 'status'],
  ),
  RequestDecisionRequest: {
    ...objectSchema(
      {
        decision: { type: 'string', enum: ['APPROVE', 'REJECT'] },
        comment: { type: 'string', minLength: 1, maxLength: 2000 },
        resolution: ref('RequestResolution'),
      },
      ['decision', 'comment'],
    ),
    if: { properties: { decision: { const: 'REJECT' } } },
    then: { not: { required: ['resolution'] } },
  },
  RequestResolution: {
    oneOf: [
      {
        ...objectSchema(
          {
            kind: { const: 'ATTENDANCE_CORRECTION' },
            workDate: {
              ...date,
              description: 'Required to create a missing record. Must match the work date of an existing record.',
            },
            status: attendanceStatus,
            segments: { type: 'array', maxItems: 2, items: ref('AttendanceSegmentInput') },
            note: nullable({ type: 'string', maxLength: 2000 }),
          },
          ['kind'],
        ),
        anyOf: [{ required: ['status'] }, { required: ['segments'] }, { required: ['note'] }],
      },
      {
        ...objectSchema(
          {
            kind: { const: 'FINE_DISPUTE' },
            amountCents: { ...money, minimum: 1, maximum: 2000000000 },
            targetPeriodId: uuid,
            effectiveDate: date,
          },
          ['kind'],
        ),
        dependentRequired: { targetPeriodId: ['effectiveDate'], effectiveDate: ['targetPeriodId'] },
        description:
          'Supply the target payroll period and effective date to resolve a fine from a closed payroll period.',
      },
      objectSchema(
        {
          kind: { const: 'ADVANCE_REQUEST' },
          periodId: uuid,
          effectiveDate: date,
          amountCents: { ...money, minimum: 1 },
        },
        ['kind', 'periodId', 'effectiveDate'],
      ),
      objectSchema({ kind: { const: 'DAY_OFF_REQUEST' }, startsOn: date, endsOn: date }, [
        'kind',
        'startsOn',
      ]),
      objectSchema(
        {
          kind: { const: 'LEAVE_REQUEST' },
          startsOn: date,
          endsOn: date,
          paid: { type: 'boolean', default: true },
        },
        ['kind', 'startsOn'],
      ),
      objectSchema({ kind: { const: 'SHIFT_CHANGE' }, scheduleId: uuid, startsOn: date }, [
        'kind',
        'scheduleId',
        'startsOn',
      ]),
    ],
    description:
      'For an approval, use the resolution matching the request type. Attendance corrections, advances, days off, leave, and shift changes require a resolution. An open-period fine dispute defaults to waiving the remaining fine when a resolution is omitted.',
  },
  RequestDecision: entitySchema(
    {
      requestId: uuid,
      step: { type: 'integer', minimum: 1 },
      decision: { type: 'string', enum: ['APPROVE', 'REJECT', 'RETURN_FOR_CHANGES'] },
      comment: nullable(textValue),
      decidedById: uuid,
      decidedAt: dateTime,
      decidedBy: ref('UserIdentity'),
    },
    ['id', 'requestId', 'step', 'decision', 'decidedById', 'decidedAt'],
  ),
  RequestCommentRequest: objectSchema({ body: { type: 'string', minLength: 1, maxLength: 5000 } }, [
    'body',
  ]),
  RequestComment: entitySchema(
    { requestId: uuid, authorId: uuid, body: textValue, author: ref('UserIdentity') },
    ['id', 'requestId', 'authorId', 'body'],
  ),
  ConversationCreateRequest: objectSchema(
    {
      type: { const: 'DIRECT', default: 'DIRECT' },
      title: nullable({ type: 'string', minLength: 1, maxLength: 200 }),
      participantIds: { type: 'array', minItems: 1, maxItems: 1, items: uuid },
    },
    ['participantIds'],
  ),
  Conversation: entitySchema(
    {
      type: { type: 'string', enum: ['DIRECT', 'REQUEST', 'BRANCH', 'GROUP'] },
      branchId: nullable(uuid),
      requestId: nullable(uuid),
      title: nullable(textValue),
      participants: arrayOf(ref('ConversationParticipant')),
      messages: arrayOf(ref('Message')),
      unreadCount: unsignedInt,
    },
    ['id', 'type', 'branchId', 'requestId', 'title'],
  ),
  ConversationParticipant: objectSchema(
    {
      conversationId: uuid,
      userId: uuid,
      joinedAt: dateTime,
      lastReadAt: nullable(dateTime),
      muted: bool,
      user: ref('UserIdentity'),
    },
    ['conversationId', 'userId', 'joinedAt', 'lastReadAt', 'muted'],
  ),
  MessageWriteRequest: objectSchema({
    body: { type: 'string', maxLength: 20000, default: '' },
    attachmentId: uuid,
  }),
  Message: entitySchema(
    {
      conversationId: uuid,
      senderId: uuid,
      body: textValue,
      type: { type: 'string', enum: ['TEXT', 'SYSTEM', 'FILE'] },
      attachment: arbitraryJson,
      attachmentId: nullable(uuid),
      editedAt: nullable(dateTime),
      deletedAt: nullable(dateTime),
      sender: ref('UserIdentity'),
      receipts: arrayOf(ref('MessageReceipt')),
    },
    ['id', 'conversationId', 'senderId', 'body', 'type'],
  ),
  MessageReceipt: objectSchema({ messageId: uuid, userId: uuid, readAt: dateTime }, [
    'messageId',
    'userId',
    'readAt',
  ]),
  Notification: entitySchema(
    {
      userId: uuid,
      type: textValue,
      title: textValue,
      body: textValue,
      data: arbitraryJson,
      dedupeKey: nullable(textValue),
      pinned: bool,
      readAt: nullable(dateTime),
    },
    ['id', 'userId', 'type', 'title', 'body', 'dedupeKey', 'pinned'],
  ),
  JournalWriteRequest: objectSchema(journalFields, ['entryDate', 'title', 'body']),
  JournalUpdateRequest: objectSchema(journalFields),
  JournalEntry: entitySchema(
    {
      ...journalFields,
      employeeId: nullable(uuid),
      authorId: uuid,
      entryDate: dateTime,
      visibility: { const: 'PRIVATE' },
      deletedAt: nullable(dateTime),
    },
    ['id', 'authorId', 'entryDate', 'title', 'body', 'visibility', 'tags'],
  ),
  AuditLog: entitySchema(
    {
      actorId: nullable(uuid),
      actorName: { type: 'string' },
      reason: nullable({ type: 'string' }),
      branchId: nullable(uuid),
      action: { type: 'string' },
      entityType: { type: 'string' },
      entityId: nullable({ type: 'string' }),
      before: nullable({ type: 'object', additionalProperties: true }),
      after: nullable({ type: 'object', additionalProperties: true }),
      metadata: nullable({ type: 'object', additionalProperties: true }),
      ipAddress: nullable({ type: 'string' }),
      userAgent: nullable({ type: 'string' }),
    },
    ['id', 'actorName', 'action', 'entityType'],
  ),
  SettingsValues: objectSchema({
    graceMinutes: { type: 'integer', minimum: 0, maximum: 120 },
    weeklyDayOff: { type: 'integer', minimum: 0, maximum: 6 },
    lunchStartMinute: { type: 'integer', minimum: 0, maximum: 1439 },
    lunchEndMinute: { type: 'integer', minimum: 1, maximum: 1440 },
    payrollAnchorDay: { type: 'integer', minimum: 1, maximum: 31 },
    language: { type: 'string', enum: ['tg', 'ru', 'en'] },
    timezone: { const: 'Asia/Dushanbe' },
    currency: { const: 'TJS' },
    pushEnabled: { type: 'boolean' },
  }),
  SettingsVersionRequest: objectSchema(
    {
      branchId: uuid,
      employeeId: uuid,
      effectiveFrom: date,
      values: ref('SettingsValues'),
      reason: { type: 'string', minLength: 1, maxLength: 2000 },
    },
    ['effectiveFrom', 'values', 'reason'],
  ),
  SettingVersion: entitySchema(
    {
      scopeKey: textValue,
      effectiveFrom: dateTime,
      values: ref('SettingsValues'),
      createdById: uuid,
    },
    ['id', 'scopeKey', 'effectiveFrom', 'values', 'createdById'],
  ),
  LateFinePolicyRequest: objectSchema(
    {
      name: { type: 'string', minLength: 1, maxLength: 160 },
      effectiveFrom: date,
      reason: { type: 'string', minLength: 1, maxLength: 1000 },
      tiers: {
        type: 'array',
        maxItems: 30,
        items: objectSchema(
          {
            minMinutes: { type: 'integer', minimum: 0, maximum: 1440 },
            maxMinutes: nullable({ type: 'integer', minimum: 0, maximum: 1440 }),
            amountCents: money,
          },
          ['minMinutes', 'maxMinutes', 'amountCents'],
        ),
      },
    },
    ['name', 'effectiveFrom', 'reason', 'tiers'],
  ),
  LateFinePolicy: entitySchema(
    {
      branchId: uuid,
      name: textValue,
      effectiveFrom: dateTime,
      effectiveTo: nullable(dateTime),
      graceMinutes: minutes,
      proportionalRestore: bool,
      createdById: uuid,
      tiers: arrayOf(
        objectSchema(
          {
            id: uuid,
            policyId: uuid,
            minMinutes: minutes,
            maxMinutes: nullable(minutes),
            amountCents: money,
          },
          ['id', 'policyId', 'minMinutes', 'maxMinutes', 'amountCents'],
        ),
      ),
    },
    ['id', 'branchId', 'name', 'effectiveFrom', 'tiers'],
  ),
  AnnouncementWriteRequest: objectSchema(
    {
      title: { type: 'string', minLength: 1, maxLength: 200 },
      content: { type: 'string', minLength: 1, maxLength: 20000 },
      scope: { type: 'string', enum: ['COMPANY', 'BRANCH', 'GROUP', 'EMPLOYEE'] },
      targetIds: arrayOf(uuid),
      attachmentIds: arrayOf(uuid),
      pinned: { type: 'boolean', default: false },
    },
    ['title', 'content', 'scope'],
  ),
  AnnouncementUpdateRequest: objectSchema({
    title: { type: 'string', minLength: 1, maxLength: 200 },
    content: { type: 'string', minLength: 1, maxLength: 20000 },
    attachmentIds: { type: 'array', maxItems: 10, items: uuid },
    pinned: bool,
  }),
  Announcement: entitySchema(
    {
      authorId: uuid,
      title: { type: 'string' },
      content: { type: 'string' },
      scope: { type: 'string', enum: ['COMPANY', 'BRANCH', 'GROUP', 'EMPLOYEE'] },
      targetIds: arrayOf(uuid),
      attachmentIds: arrayOf(uuid),
      pinned: bool,
      archivedAt: nullable(dateTime),
    },
    [
      'id',
      'authorId',
      'title',
      'content',
      'scope',
      'targetIds',
      'attachmentIds',
      'pinned',
      'archivedAt',
    ],
  ),
  FileUploadRequest: objectSchema(
    {
      name: { type: 'string', minLength: 1, maxLength: 180 },
      mediaType: {
        type: 'string',
        enum: [
          'image/jpeg',
          'image/png',
          'image/webp',
          'video/mp4',
          'application/pdf',
          'text/plain',
          'application/octet-stream',
        ],
      },
      base64: { type: 'string', contentEncoding: 'base64', maxLength: 7000000 },
    },
    ['name', 'mediaType', 'base64'],
  ),
  StoredFile: objectSchema(
    {
      id: uuid,
      name: { type: 'string' },
      mediaType: { type: 'string' },
      size: { type: 'integer', minimum: 1 },
      createdAt: dateTime,
    },
    ['id', 'name', 'mediaType', 'size', 'createdAt'],
  ),
  Dashboard: { oneOf: [ref('EmployeeDashboard'), ref('AdministratorDashboard')] },
  EmployeeDashboard: objectSchema(
    {
      attendance: nullable(ref('Attendance')),
      schedules: arrayOf(ref('ScheduleAssignment')),
      payroll: nullable(ref('PayrollSlip')),
      requests: unsignedInt,
      unreadNotifications: unsignedInt,
      unreadMessages: unsignedInt,
      pendingRuleIds: arrayOf(uuid),
    },
    [
      'attendance',
      'schedules',
      'payroll',
      'requests',
      'unreadNotifications',
      'unreadMessages',
      'pendingRuleIds',
    ],
    true,
  ),
  AdministratorDashboard: objectSchema(
    {
      totalEmployees: unsignedInt,
      activeEmployees: unsignedInt,
      branches: unsignedInt,
      attendance: arrayOf(
        objectSchema(
          { status: attendanceStatus, _count: objectSchema({ _all: unsignedInt }, ['_all']) },
          ['status', '_count'],
        ),
      ),
      attendanceUnrecorded: unsignedInt,
      pendingRequests: unsignedInt,
      payroll: objectSchema(
        {
          grossAmountCents: nullable(signedMoney),
          paidAmountCents: nullable(signedMoney),
          remainingPayableCents: nullable(signedMoney),
        },
        ['grossAmountCents', 'paidAmountCents', 'remainingPayableCents'],
      ),
      fines: arrayOf(
        objectSchema(
          {
            kind: lateFineKind,
            _sum: objectSchema({ originalAmountCents: nullable(money) }, ['originalAmountCents']),
            _count: objectSchema({ _all: unsignedInt }, ['_all']),
          },
          ['kind', '_sum', '_count'],
        ),
      ),
    },
    [
      'totalEmployees',
      'activeEmployees',
      'branches',
      'attendance',
      'attendanceUnrecorded',
      'pendingRequests',
      'payroll',
      'fines',
    ],
    true,
  ),
  AttendanceReportRow: objectSchema(
    {
      workDate: dateTime,
      employeeNo: textValue,
      employee: textValue,
      status: attendanceStatus,
      checkInAt: nullable(dateTime),
      checkOutAt: nullable(dateTime),
      breakMinutes: minutes,
      approvedAt: nullable(dateTime),
      workedMinutes: minutes,
      lateMinutes: minutes,
    },
    [
      'workDate',
      'employeeNo',
      'employee',
      'status',
      'checkInAt',
      'checkOutAt',
      'breakMinutes',
      'approvedAt',
      'workedMinutes',
      'lateMinutes',
    ],
  ),
  BranchAnalyticsReportRow: objectSchema(
    {
      attendanceRows: unsignedInt,
      lateRows: unsignedInt,
      absenceRows: unsignedInt,
      workedMinutes: minutes,
    },
    ['attendanceRows', 'lateRows', 'absenceRows', 'workedMinutes'],
  ),
  BalanceReportRow: objectSchema(
    {
      employeeId: uuid,
      periodId: uuid,
      date: dateTime,
      kind: textValue,
      originalMinutes: minutes,
      remainingMinutes: minutes,
      status: textValue,
    },
    ['employeeId', 'periodId', 'date', 'kind', 'originalMinutes', 'remainingMinutes', 'status'],
  ),
  PayrollReportRow: objectSchema(
    {
      period: textValue,
      employeeNo: textValue,
      employee: textValue,
      scheduledMinutes: minutes,
      workedMinutes: minutes,
      overtimeMinutes: minutes,
      deficitMinutes: minutes,
      baseAmountCents: money,
      additionsCents: signedMoney,
      deductionsCents: signedMoney,
      netAmountCents: signedMoney,
      paidAmountCents: signedMoney,
      remainingPayableCents: signedMoney,
      currency: textValue,
      status: enumSchema(PayrollSlipStatus),
    },
    [
      'period',
      'employeeNo',
      'employee',
      'scheduledMinutes',
      'workedMinutes',
      'overtimeMinutes',
      'deficitMinutes',
      'baseAmountCents',
      'additionsCents',
      'deductionsCents',
      'netAmountCents',
      'paidAmountCents',
      'remainingPayableCents',
      'currency',
      'status',
    ],
  ),
  LedgerReportRow: {
    allOf: [
      ref('LedgerEntry'),
      {
        properties: {
          metadata: nullable({
            type: 'string',
            description: 'Serialized JSON metadata when present.',
          }),
        },
      },
    ],
  },
  RuleAcceptanceReportRow: objectSchema(
    {
      id: uuid,
      ruleSetId: uuid,
      userId: uuid,
      acceptedAt: dateTime,
      ipAddress: nullable(textValue),
      userAgent: nullable(textValue),
      title: textValue,
      version: textValue,
      email: { type: 'string', format: 'email' },
    },
    ['id', 'ruleSetId', 'userId', 'acceptedAt', 'title', 'version', 'email'],
  ),
  EmployeesReportRow: objectSchema(
    {
      employeeNo: textValue,
      firstName: textValue,
      lastName: textValue,
      position: textValue,
      workMode: textValue,
      employmentType: textValue,
      hireDate: dateTime,
      terminationDate: nullable(dateTime),
      active: bool,
    },
    [
      'employeeNo',
      'firstName',
      'lastName',
      'position',
      'workMode',
      'employmentType',
      'hireDate',
      'terminationDate',
      'active',
    ],
  ),
  AuditReportRow: objectSchema(
    {
      createdAt: dateTime,
      actorId: nullable(uuid),
      action: textValue,
      entityType: textValue,
      entityId: nullable(textValue),
      metadata: nullable(textValue),
    },
    ['createdAt', 'actorId', 'action', 'entityType', 'entityId', 'metadata'],
  ),
  DistributionInfo: objectSchema(
    {
      apiBasePath: { type: 'string' },
      version: { type: 'string' },
      webUrl: nullable({ type: 'string', format: 'uri' }),
      installationUrl: nullable({ type: 'string', format: 'uri' }),
      android: objectSchema(
        {
          format: { type: 'string' },
          downloadUrl: nullable({ type: 'string', format: 'uri' }),
          version: nullable({ type: 'string' }),
        },
        ['format'],
      ),
      iphone: objectSchema(
        {
          format: { type: 'string' },
          url: nullable({ type: 'string', format: 'uri' }),
          instructions: { type: 'string' },
        },
        ['format', 'instructions'],
      ),
    },
    ['apiBasePath', 'version', 'android', 'iphone'],
  ),
};

const paths: Record<string, Partial<Record<HttpMethod, ReturnType<typeof operation>>>> = {};
const add = (method: HttpMethod, routePath: string, value: ReturnType<typeof operation>) => {
  paths[routePath] ??= {};
  paths[routePath]![method] = value;
};
const pageResponse = (entity: string) => pageEnvelope(ref(entity));
const itemResponse = (entity: string) => dataEnvelope(ref(entity));
const listResponse = (entity: string) => dataEnvelope(arrayOf(ref(entity)));
const idParam = path('id');
const reasonBody = ref('ReasonRequest');

// Authentication and session lifecycle.
add(
  'get',
  '/',
  operation({
    operationId: 'getServiceInfo',
    tags: ['Service'],
    summary: 'Get service and documentation links',
    response: dataEnvelope(
      objectSchema({ name: textValue, version: textValue, health: textValue, docs: textValue }, [
        'name',
        'version',
        'health',
        'docs',
      ]),
    ),
    public: true,
    serverRoot: true,
  }),
);
add(
  'get',
  '/health/live',
  operation({
    operationId: 'checkLiveness',
    tags: ['Service'],
    summary: 'Check whether the HTTP service is running',
    response: dataEnvelope(
      objectSchema({ status: { const: 'ok' }, service: { const: 'journal-api' } }, [
        'status',
        'service',
      ]),
    ),
    public: true,
    serverRoot: true,
  }),
);
add(
  'get',
  '/health/ready',
  operation({
    operationId: 'checkReadiness',
    tags: ['Service'],
    summary: 'Check whether PostgreSQL is reachable',
    response: dataEnvelope(
      objectSchema({ status: { const: 'ready' }, database: { const: 'ok' } }, [
        'status',
        'database',
      ]),
    ),
    responses: {
      '503': jsonResponse(
        'The database is unavailable.',
        dataEnvelope(
          objectSchema({ status: { const: 'unavailable' }, database: { const: 'unavailable' } }, [
            'status',
            'database',
          ]),
        ),
      ),
    },
    public: true,
    serverRoot: true,
  }),
);
add(
  'post',
  '/auth/login',
  operation({
    operationId: 'login',
    tags: ['Auth'],
    summary: 'Sign in and create a session',
    body: ref('LoginRequest'),
    response: itemResponse('LoginResult'),
    public: true,
  }),
);
add(
  'post',
  '/auth/refresh',
  operation({
    operationId: 'refreshSession',
    tags: ['Auth'],
    summary: 'Rotate a refresh token',
    body: ref('RefreshTokenRequest'),
    response: dataEnvelope(ref('TokenPair')),
    public: true,
  }),
);
add(
  'post',
  '/auth/logout',
  operation({
    operationId: 'logout',
    tags: ['Auth'],
    summary: 'Revoke the refresh-token session family',
    body: ref('RefreshTokenRequest'),
    successCode: '204',
    public: true,
  }),
);
add(
  'post',
  '/auth/logout-all',
  operation({
    operationId: 'logoutAll',
    tags: ['Auth'],
    summary: 'Revoke every session for the authenticated account',
    successCode: '204',
  }),
);
add(
  'get',
  '/auth/me',
  operation({
    operationId: 'getCurrentUser',
    tags: ['Auth'],
    summary: 'Get the current account and authority',
    response: itemResponse('User'),
  }),
);
add(
  'post',
  '/auth/change-password',
  operation({
    operationId: 'changePassword',
    tags: ['Auth'],
    summary: 'Change the current password and revoke existing sessions',
    body: ref('ChangePasswordRequest'),
    successCode: '204',
  }),
);
add(
  'get',
  '/auth/sessions',
  operation({
    operationId: 'listSessions',
    tags: ['Auth'],
    summary: 'List session families for the current account',
    response: listResponse('Session'),
  }),
);
add(
  'delete',
  '/auth/sessions/{familyId}',
  operation({
    operationId: 'revokeSession',
    tags: ['Auth'],
    summary: 'Revoke one session family',
    parameters: [path('familyId')],
    successCode: '204',
  }),
);

// Branches.
add(
  'get',
  '/branches',
  operation({
    operationId: 'listBranches',
    tags: ['Branches'],
    summary: 'List accessible branches',
    parameters: [
      ...pagination,
      query('search', { type: 'string', maxLength: 160 }),
      query('status', { type: 'string', enum: ['ACTIVE', 'ARCHIVED'] }),
    ],
    response: pageResponse('Branch'),
  }),
);
add(
  'post',
  '/branches',
  operation({
    operationId: 'createBranch',
    tags: ['Branches'],
    summary: 'Create a branch',
    body: ref('BranchCreateRequest'),
    successCode: '201',
    response: itemResponse('Branch'),
  }),
);
add(
  'get',
  '/branches/{id}',
  operation({
    operationId: 'getBranch',
    tags: ['Branches'],
    summary: 'Get a branch',
    parameters: [idParam],
    response: itemResponse('Branch'),
  }),
);
add(
  'patch',
  '/branches/{id}',
  operation({
    operationId: 'updateBranch',
    tags: ['Branches'],
    summary: 'Update branch metadata',
    parameters: [idParam],
    body: ref('BranchUpdateRequest'),
    response: itemResponse('Branch'),
  }),
);
add(
  'post',
  '/branches/{id}/archive',
  operation({
    operationId: 'archiveBranch',
    tags: ['Branches'],
    summary: 'Archive a branch without deleting history',
    parameters: [idParam],
    body: ref('BranchArchiveRequest'),
    response: itemResponse('Branch'),
  }),
);
add(
  'post',
  '/branches/{id}/restore',
  operation({
    operationId: 'restoreBranch',
    tags: ['Branches'],
    summary: 'Restore an archived branch',
    parameters: [idParam],
    body: reasonBody,
    response: itemResponse('Branch'),
  }),
);

// Administrator lifecycle and delegated authority.
add(
  'get',
  '/administrators/permissions',
  operation({
    operationId: 'listDelegablePermissions',
    tags: ['Administrators'],
    summary: 'List permissions the actor may delegate',
    response: listResponse('Permission'),
  }),
);
add(
  'get',
  '/administrators',
  operation({
    operationId: 'listAdministrators',
    tags: ['Administrators'],
    summary: 'List scoped administrators',
    parameters: [
      ...pagination,
      query('branchId', uuid),
      query('roleCode', {
        type: 'string',
        enum: ['OWNER', 'GLOBAL_ADMIN', 'BRANCH_MANAGER', 'BRANCH_ADMIN', 'ASSIGNED_ADMIN'],
      }),
      query('status', { type: 'string' }),
      query('search', { type: 'string', maxLength: 320 }),
    ],
    response: pageResponse('User'),
  }),
);
add(
  'get',
  '/administrators/{id}',
  operation({
    operationId: 'getAdministrator',
    tags: ['Administrators'],
    summary: 'Get a scoped administrator and current authority',
    parameters: [idParam],
    response: itemResponse('User'),
  }),
);
add(
  'patch',
  '/administrators/{id}',
  operation({
    operationId: 'updateAdministrator',
    tags: ['Administrators'],
    summary: 'Update an administrator email address',
    parameters: [idParam],
    body: ref('AdministratorUpdateRequest'),
    response: itemResponse('User'),
  }),
);
add(
  'post',
  '/administrators',
  operation({
    operationId: 'createAdministrator',
    tags: ['Administrators'],
    summary: 'Create an administrator with scoped authority',
    body: ref('AdministratorCreateRequest'),
    successCode: '201',
    response: itemResponse('User'),
  }),
);
add(
  'put',
  '/administrators/{id}/authority',
  operation({
    operationId: 'replaceAdministratorAuthority',
    tags: ['Administrators'],
    summary: 'Replace roles, scopes, permissions, and assigned employees',
    parameters: [idParam],
    body: ref('AuthorityRequest'),
    response: itemResponse('User'),
  }),
);
add(
  'put',
  '/administrators/{id}/employees',
  operation({
    operationId: 'replaceAdministratorEmployees',
    tags: ['Administrators'],
    summary: 'Replace an assigned administrator’s employees',
    parameters: [idParam],
    body: ref('AdministratorEmployeeAssignmentRequest'),
    response: listResponse('EmployeeAdminAssignment'),
  }),
);
add(
  'post',
  '/administrators/{id}/reset-password',
  operation({
    operationId: 'resetAdministratorPassword',
    tags: ['Administrators'],
    summary: 'Set a temporary administrator password',
    parameters: [idParam],
    body: ref('ResetPasswordRequest'),
    successCode: '204',
  }),
);
add(
  'post',
  '/administrators/{id}/archive',
  operation({
    operationId: 'archiveAdministrator',
    tags: ['Administrators'],
    summary: 'Remove administrator authority and revoke sessions',
    parameters: [idParam],
    body: reasonBody,
    response: itemResponse('User'),
  }),
);
for (const action of ['block', 'suspend', 'unblock'] as const) {
  add(
    'post',
    `/administrators/{id}/${action}`,
    operation({
      operationId: `${action}Administrator`,
      tags: ['Administrators'],
      summary: `${action[0]!.toUpperCase()}${action.slice(1)} an administrator account`,
      parameters: [idParam],
      body: reasonBody,
      response: itemResponse('User'),
    }),
  );
}
add(
  'post',
  '/administrators/{id}/restore',
  operation({
    operationId: 'restoreAdministrator',
    tags: ['Administrators'],
    summary: 'Restore archived administrator authority',
    parameters: [idParam],
    body: ref('AuthorityRequest'),
    response: itemResponse('User'),
  }),
);

// Employee lifecycle.
add(
  'get',
  '/employees',
  operation({
    operationId: 'listEmployees',
    tags: ['Employees'],
    summary: 'List employees within resource scope',
    parameters: [
      ...pagination,
      query('branchId', uuid),
      query('search', { type: 'string', maxLength: 160 }),
      query('workMode', { type: 'string', enum: ['STANDARD', 'CARGO'] }),
      query('status', { type: 'string', enum: ['ACTIVE', 'BLOCKED', 'SUSPENDED', 'ARCHIVED'] }),
      query('groupId', uuid),
    ],
    response: pageResponse('Employee'),
  }),
);
add(
  'post',
  '/employees',
  operation({
    operationId: 'createEmployee',
    tags: ['Employees'],
    summary: 'Create an employee, account, employment, salary, and optional assignments',
    body: ref('EmployeeCreateRequest'),
    successCode: '201',
    response: itemResponse('Employee'),
  }),
);
add(
  'get',
  '/employees/{id}',
  operation({
    operationId: 'getEmployee',
    tags: ['Employees'],
    summary: 'Get an employee profile',
    parameters: [idParam],
    response: itemResponse('Employee'),
  }),
);
add(
  'patch',
  '/employees/{id}',
  operation({
    operationId: 'updateEmployee',
    tags: ['Employees'],
    summary: 'Update employee profile metadata',
    parameters: [idParam],
    body: ref('EmployeeUpdateRequest'),
    response: itemResponse('Employee'),
  }),
);
for (const action of ['block', 'unblock', 'suspend'] as const) {
  add(
    'post',
    `/employees/{id}/${action}`,
    operation({
      operationId: `${action}Employee`,
      tags: ['Employees'],
      summary: `${action[0]!.toUpperCase()}${action.slice(1)} an employee account`,
      parameters: [idParam],
      body: reasonBody,
      response: itemResponse('Employee'),
    }),
  );
}
add(
  'post',
  '/employees/{id}/archive',
  operation({
    operationId: 'archiveEmployee',
    tags: ['Employees'],
    summary: 'Archive an employee after final settlement',
    parameters: [idParam],
    body: ref('EmployeeArchiveRequest'),
    response: itemResponse('Employee'),
  }),
);
add(
  'post',
  '/employees/{id}/restore',
  operation({
    operationId: 'restoreEmployee',
    tags: ['Employees'],
    summary: 'Rehire an archived employee',
    parameters: [idParam],
    body: ref('EmployeeRestoreRequest'),
    response: itemResponse('Employee'),
  }),
);
add(
  'post',
  '/employees/{id}/transfer',
  operation({
    operationId: 'transferEmployee',
    tags: ['Employees'],
    summary: 'Transfer an employee to another branch',
    parameters: [idParam],
    body: ref('EmployeeTransferRequest'),
    response: itemResponse('Employee'),
  }),
);
add(
  'post',
  '/employees/{id}/reset-password',
  operation({
    operationId: 'resetEmployeePassword',
    tags: ['Employees'],
    summary: 'Set a temporary employee password',
    parameters: [idParam],
    body: ref('ResetPasswordRequest'),
    successCode: '204',
  }),
);
add(
  'put',
  '/employees/{id}/administrators',
  operation({
    operationId: 'replaceEmployeeAdministrators',
    tags: ['Employees'],
    summary: 'Replace employee-specific administrator assignments',
    parameters: [idParam],
    body: ref('EmployeeAdministratorsRequest'),
    response: listResponse('EmployeeAdminAssignment'),
  }),
);
add(
  'get',
  '/employees/{id}/salary-history',
  operation({
    operationId: 'listEmployeeSalaryHistory',
    tags: ['Employees'],
    summary: 'List effective-dated salary versions',
    parameters: [idParam],
    response: listResponse('SalaryHistory'),
  }),
);
add(
  'post',
  '/employees/{id}/salary',
  operation({
    operationId: 'changeEmployeeSalary',
    tags: ['Employees'],
    summary: 'Create an effective-dated salary version',
    parameters: [idParam],
    body: ref('SalaryChangeRequest'),
    successCode: '201',
    response: itemResponse('SalaryHistory'),
  }),
);
add(
  'post',
  '/employees/{id}/schedule',
  operation({
    operationId: 'changeEmployeeSchedule',
    tags: ['Employees'],
    summary: 'Create a new effective-dated schedule assignment',
    parameters: [idParam],
    body: ref('EmployeeScheduleRequest'),
    successCode: '201',
    response: itemResponse('ScheduleAssignment'),
  }),
);

// Groups, schedules, attendance, and holidays.
add(
  'get',
  '/groups',
  operation({
    operationId: 'listEmployeeGroups',
    tags: ['Groups'],
    summary: 'List employee groups and active memberships',
    parameters: [query('branchId', uuid)],
    response: listResponse('EmployeeGroup'),
  }),
);
add(
  'post',
  '/groups',
  operation({
    operationId: 'createEmployeeGroup',
    tags: ['Groups'],
    summary: 'Create an employee group',
    body: ref('GroupWriteRequest'),
    successCode: '201',
    response: itemResponse('EmployeeGroup'),
  }),
);
add(
  'patch',
  '/groups/{id}',
  operation({
    operationId: 'updateEmployeeGroup',
    tags: ['Groups'],
    summary: 'Update or deactivate an employee group',
    parameters: [idParam],
    body: ref('GroupUpdateRequest'),
    response: itemResponse('EmployeeGroup'),
  }),
);
add(
  'post',
  '/groups/{id}/memberships',
  operation({
    operationId: 'assignEmployeeGroup',
    tags: ['Groups'],
    summary: 'End the current membership and assign an employee to this group',
    parameters: [idParam],
    body: ref('GroupMembershipRequest'),
    successCode: '201',
    response: itemResponse('GroupMembership'),
  }),
);
add(
  'get',
  '/schedules',
  operation({
    operationId: 'listSchedules',
    tags: ['Schedules'],
    summary: 'List schedule versions',
    parameters: [
      ...pagination,
      query('branchId', uuid),
      query('workMode', { type: 'string', enum: ['STANDARD', 'CARGO'] }),
      query('active', { type: 'string', enum: ['true', 'false'] }),
    ],
    response: pageResponse('Schedule'),
  }),
);
add(
  'post',
  '/schedules',
  operation({
    operationId: 'createSchedule',
    tags: ['Schedules'],
    summary: 'Create an immutable schedule version',
    body: ref('ScheduleCreateRequest'),
    successCode: '201',
    response: itemResponse('Schedule'),
  }),
);
add(
  'get',
  '/schedules/{id}',
  operation({
    operationId: 'getSchedule',
    tags: ['Schedules'],
    summary: 'Get a schedule version and assignments',
    parameters: [idParam],
    response: itemResponse('Schedule'),
  }),
);
add(
  'put',
  '/schedules/{id}/days',
  operation({
    operationId: 'replaceScheduleDays',
    tags: ['Schedules'],
    summary: 'Replace the days of an unused schedule version',
    parameters: [idParam],
    body: arrayOf(ref('ScheduleDayInput')),
    response: itemResponse('Schedule'),
  }),
);
add(
  'post',
  '/schedules/{id}/versions',
  operation({
    operationId: 'createScheduleVersion',
    tags: ['Schedules'],
    summary: 'Create the next immutable schedule version and optionally reassign active employees',
    parameters: [idParam],
    body: ref('ScheduleVersionRequest'),
    successCode: '201',
    response: itemResponse('Schedule'),
  }),
);
add(
  'get',
  '/schedules/{id}/history',
  operation({
    operationId: 'getScheduleHistory',
    tags: ['Schedules'],
    summary: 'List every version in a schedule code history',
    parameters: [idParam],
    response: listResponse('Schedule'),
  }),
);
add(
  'post',
  '/schedules/assignments',
  operation({
    operationId: 'assignSchedule',
    tags: ['Schedules'],
    summary: 'Assign a schedule version to an employee',
    body: ref('ScheduleAssignmentRequest'),
    successCode: '201',
    response: itemResponse('ScheduleAssignment'),
  }),
);
add(
  'get',
  '/attendance',
  operation({
    operationId: 'listAttendance',
    tags: ['Attendance'],
    summary: 'List scoped attendance records',
    parameters: [
      ...pagination,
      query('branchId', uuid),
      query('employeeId', uuid),
      query('from', date),
      query('to', date),
      query('status', { type: 'string' }),
    ],
    response: pageResponse('Attendance'),
  }),
);
add(
  'get',
  '/attendance/{id}',
  operation({
    operationId: 'getAttendance',
    tags: ['Attendance'],
    summary: 'Get a scoped attendance record with segments, calculations, and revision history',
    parameters: [idParam],
    response: itemResponse('Attendance'),
  }),
);
add(
  'post',
  '/attendance',
  operation({
    operationId: 'createAttendance',
    tags: ['Attendance'],
    summary: 'Create attendance and reconcile time and financial effects',
    body: ref('AttendanceWriteRequest'),
    successCode: '201',
    response: itemResponse('Attendance'),
  }),
);
add(
  'post',
  '/attendance/bulk',
  operation({
    operationId: 'bulkCreateAttendance',
    tags: ['Attendance'],
    summary: 'Atomically create up to ten attendance records',
    body: objectSchema(
      {
        records: { type: 'array', minItems: 1, maxItems: 10, items: ref('AttendanceWriteRequest') },
      },
      ['records'],
    ),
    successCode: '201',
    response: listResponse('Attendance'),
  }),
);
add(
  'patch',
  '/attendance/bulk',
  operation({
    operationId: 'bulkCorrectAttendance',
    tags: ['Attendance'],
    summary: 'Atomically correct up to fifty attendance records',
    body: ref('AttendanceBulkUpdateRequest'),
    response: listResponse('Attendance'),
  }),
);
add(
  'patch',
  '/attendance/{id}',
  operation({
    operationId: 'correctAttendance',
    tags: ['Attendance'],
    summary: 'Correct attendance and reverse/repost dependent calculations',
    parameters: [idParam],
    body: ref('AttendanceUpdateRequest'),
    response: itemResponse('Attendance'),
  }),
);
add(
  'post',
  '/attendance/bulk/approve',
  operation({
    operationId: 'bulkApproveAttendance',
    tags: ['Attendance'],
    summary: 'Approve and lock up to one hundred attendance records',
    body: ref('AttendanceBulkApproveRequest'),
    response: listResponse('Attendance'),
  }),
);
add(
  'post',
  '/attendance/{id}/approve',
  operation({
    operationId: 'approveAttendance',
    tags: ['Attendance'],
    summary: 'Approve and lock an attendance record',
    parameters: [idParam],
    body: objectSchema({
      reason: { type: 'string', minLength: 3, maxLength: 1000, default: 'Attendance approved' },
    }),
    bodyRequired: false,
    response: itemResponse('Attendance'),
  }),
);
add(
  'get',
  '/holidays/weekly-days-off',
  operation({
    operationId: 'listWeeklyDaysOff',
    tags: ['Holidays'],
    summary: 'List scoped effective-dated weekly day-off assignments',
    parameters: [
      query('branchId', uuid),
      query('groupId', uuid),
      query('employeeId', uuid),
      query('activeOn', date),
    ],
    response: listResponse('WeeklyDayOff'),
  }),
);
add(
  'post',
  '/holidays/weekly-days-off',
  operation({
    operationId: 'createWeeklyDayOff',
    tags: ['Holidays'],
    summary: 'Create an effective-dated weekly day-off assignment',
    body: ref('WeeklyDayOffRequest'),
    successCode: '201',
    response: itemResponse('WeeklyDayOff'),
  }),
);
add(
  'post',
  '/holidays/weekly-days-off/{id}/end',
  operation({
    operationId: 'endWeeklyDayOff',
    tags: ['Holidays'],
    summary: 'End a weekly day-off assignment without deleting history',
    parameters: [idParam],
    body: ref('WeeklyDayOffEndRequest'),
    response: itemResponse('WeeklyDayOff'),
  }),
);
add(
  'get',
  '/holidays',
  operation({
    operationId: 'listHolidays',
    tags: ['Holidays'],
    summary: 'List holidays intersecting a date range',
    parameters: [query('from', date), query('to', date)],
    response: listResponse('Holiday'),
  }),
);
add(
  'post',
  '/holidays',
  operation({
    operationId: 'createHoliday',
    tags: ['Holidays'],
    summary: 'Create a scoped holiday definition',
    body: ref('HolidayWriteRequest'),
    successCode: '201',
    response: itemResponse('Holiday'),
  }),
);
add(
  'post',
  '/holidays/{id}/apply',
  operation({
    operationId: 'applyHoliday',
    tags: ['Holidays'],
    summary: 'Apply a holiday to scoped employee attendance',
    parameters: [idParam],
    response: dataEnvelope(
      objectSchema(
        {
          holidayId: uuid,
          employees: { type: 'integer', minimum: 0 },
          dates: { type: 'integer', minimum: 0 },
          attendanceRecordsCreated: { type: 'integer', minimum: 0 },
        },
        ['holidayId', 'employees', 'dates', 'attendanceRecordsCreated'],
      ),
    ),
  }),
);
add(
  'post',
  '/holidays/{id}/cancel',
  operation({
    operationId: 'cancelHoliday',
    tags: ['Holidays'],
    summary: 'Cancel a holiday',
    parameters: [idParam],
    body: reasonBody,
    response: itemResponse('Holiday'),
  }),
);

// Time balance and compensation.
add(
  'get',
  '/time-balances/employees/{employeeId}',
  operation({
    operationId: 'getEmployeeTimeBalance',
    tags: ['Time balances'],
    summary: 'Get debts, credits, allocations, cargo operations, and settlement for a period',
    parameters: [path('employeeId'), query('periodId', uuid)],
    response: dataEnvelope(ref('TimeBalance')),
  }),
);
add(
  'get',
  '/compensation/periods/{periodId}',
  operation({
    operationId: 'getPeriodCompensation',
    tags: ['Compensation'],
    summary: 'Get compensation state for a payroll period',
    parameters: [path('periodId')],
    response: dataEnvelope(ref('CompensationState')),
  }),
);
add(
  'post',
  '/compensation/periods/{periodId}/rebuild',
  operation({
    operationId: 'rebuildPeriodCompensation',
    tags: ['Compensation'],
    summary: 'Rebuild FIFO compensation and financial restoration',
    parameters: [path('periodId')],
    body: reasonBody,
    response: dataEnvelope(ref('CompensationRebuild')),
  }),
);

// Payroll ledger and settlement.
add(
  'get',
  '/payroll/periods',
  operation({
    operationId: 'listPayrollPeriods',
    tags: ['Payroll'],
    summary: 'List scoped payroll periods',
    response: listResponse('PayrollPeriod'),
  }),
);
add(
  'get',
  '/payroll/periods/{id}',
  operation({
    operationId: 'getPayrollPeriod',
    tags: ['Payroll'],
    summary: 'Get an accessible payroll period and related records',
    parameters: [idParam],
    response: itemResponse('PayrollPeriod'),
  }),
);
add(
  'post',
  '/payroll/periods/generate',
  operation({
    operationId: 'generatePayrollPeriod',
    tags: ['Payroll'],
    summary: 'Generate an anchored payroll period',
    body: ref('PayrollGenerateRequest'),
    successCode: '201',
    response: itemResponse('PayrollPeriod'),
  }),
);
add(
  'post',
  '/payroll/periods/{periodId}/calculate/{employeeId}',
  operation({
    operationId: 'calculatePayrollSlip',
    tags: ['Payroll'],
    summary: 'Calculate or recalculate a payroll slip',
    parameters: [path('periodId'), path('employeeId')],
    response: dataEnvelope(
      objectSchema(
        {
          slip: ref('PayrollSlip'),
          calculation: ref('PayrollCalculation'),
          idempotentReplay: bool,
        },
        ['slip', 'calculation', 'idempotentReplay'],
      ),
    ),
  }),
);
add(
  'post',
  '/payroll/periods/{id}/settle',
  operation({
    operationId: 'settlePayrollBalance',
    tags: ['Payroll'],
    summary: 'Settle the remaining period time balance',
    parameters: [idParam],
    body: ref('PayrollSettlementRequest'),
    successCode: '201',
    response: itemResponse('PayrollSettlement'),
  }),
);
add(
  'post',
  '/payroll/periods/{id}/close',
  operation({
    operationId: 'closePayrollPeriod',
    tags: ['Payroll'],
    summary: 'Lock and close a settled payroll period',
    parameters: [idParam],
    body: reasonBody,
    response: itemResponse('PayrollPeriod'),
  }),
);
add(
  'post',
  '/payroll/periods/{id}/corrections',
  operation({
    operationId: 'correctClosedPayrollPeriod',
    tags: ['Payroll'],
    summary: 'Post an audited correction to an open payroll period',
    parameters: [idParam],
    body: ref('PayrollCorrectionRequest'),
    successCode: '201',
    response: itemResponse('LedgerEntryResult'),
  }),
);
add(
  'get',
  '/payroll/slips',
  operation({
    operationId: 'listPayrollSlips',
    tags: ['Payroll'],
    summary: 'List scoped payroll slips',
    response: listResponse('PayrollSlip'),
  }),
);
add(
  'post',
  '/payroll/slips/{id}/approve',
  operation({
    operationId: 'approvePayrollSlip',
    tags: ['Payroll'],
    summary: 'Approve a calculated payroll slip',
    parameters: [idParam],
    response: itemResponse('PayrollSlip'),
  }),
);
add(
  'post',
  '/payroll/salary-changes',
  operation({
    operationId: 'createSalaryChange',
    tags: ['Payroll'],
    summary: 'Create an effective-dated salary change',
    body: ref('SalaryHistoryRequest'),
    successCode: '201',
    response: itemResponse('SalaryHistory'),
  }),
);
add(
  'post',
  '/payroll/bonuses',
  operation({
    operationId: 'recordBonus',
    tags: ['Payroll'],
    summary: 'Record an idempotent payroll bonus',
    body: ref('PayrollAdjustmentRequest'),
    successCode: '201',
    response: itemResponse('LedgerEntryResult'),
  }),
);
add(
  'post',
  '/payroll/advances',
  operation({
    operationId: 'recordAdvance',
    tags: ['Payroll'],
    summary: 'Record an idempotent salary advance',
    body: ref('PayrollAdjustmentRequest'),
    successCode: '201',
    response: itemResponse('LedgerEntryResult'),
  }),
);
add(
  'post',
  '/payroll/payments',
  operation({
    operationId: 'recordSalaryPayment',
    tags: ['Payroll'],
    summary: 'Record an idempotent salary payment',
    body: ref('SalaryPaymentRequest'),
    successCode: '201',
    response: dataEnvelope(
      objectSchema(
        {
          entry: ref('LedgerEntry'),
          slip: ref('PayrollSlip'),
          idempotentReplay: { type: 'boolean' },
        },
        ['entry', 'slip', 'idempotentReplay'],
      ),
    ),
  }),
);
add(
  'get',
  '/payroll/fines',
  operation({
    operationId: 'listPayrollFines',
    tags: ['Payroll'],
    summary: 'List attendance and manual fines',
    response: listResponse('PayrollFine'),
  }),
);
add(
  'post',
  '/payroll/fines/manual',
  operation({
    operationId: 'recordManualFine',
    tags: ['Payroll'],
    summary: 'Record an idempotent manual fine',
    body: ref('ManualFineRequest'),
    successCode: '201',
    response: dataEnvelope(
      objectSchema(
        {
          fine: ref('PayrollFine'),
          entry: ref('LedgerEntry'),
          idempotentReplay: { type: 'boolean' },
        },
        ['fine', 'entry', 'idempotentReplay'],
      ),
    ),
  }),
);
add(
  'post',
  '/payroll/fines/{id}/waive',
  operation({
    operationId: 'waiveFine',
    tags: ['Payroll'],
    summary: 'Waive all or part of a fine',
    parameters: [idParam],
    body: ref('FineWaiveRequest'),
    successCode: '201',
    response: dataEnvelope(
      objectSchema(
        {
          fine: ref('PayrollFine'),
          entry: ref('LedgerEntry'),
          idempotentReplay: { type: 'boolean' },
        },
        ['fine', 'entry', 'idempotentReplay'],
      ),
    ),
  }),
);
add(
  'get',
  '/payroll/ledger',
  operation({
    operationId: 'listPayrollLedger',
    tags: ['Payroll'],
    summary: 'List scoped payroll ledger entries',
    response: listResponse('LedgerEntry'),
  }),
);
add(
  'post',
  '/payroll/ledger',
  operation({
    operationId: 'createPayrollLedgerEntry',
    tags: ['Payroll'],
    summary: 'Create a pending payroll ledger entry',
    body: ref('LedgerWriteRequest'),
    successCode: '201',
    response: itemResponse('LedgerEntry'),
  }),
);
add(
  'post',
  '/payroll/ledger/{id}/approve',
  operation({
    operationId: 'approvePayrollLedgerEntry',
    tags: ['Payroll'],
    summary: 'Approve and post a pending ledger entry',
    parameters: [idParam],
    response: itemResponse('LedgerEntry'),
  }),
);
add(
  'post',
  '/payroll/ledger/{id}/reverse',
  operation({
    operationId: 'reversePayrollLedgerEntry',
    tags: ['Payroll'],
    summary: 'Post an immutable reversal for a ledger entry',
    parameters: [idParam],
    body: reasonBody,
    successCode: '201',
    response: itemResponse('LedgerEntry'),
  }),
);

// Rules and mandatory acceptance.
add(
  'get',
  '/rules',
  operation({
    operationId: 'listRules',
    tags: ['Rules'],
    summary: 'List visible rule versions',
    parameters: [
      ...pagination,
      query('branchId', uuid),
      query('status', { type: 'string', enum: ['DRAFT', 'PUBLISHED', 'RETIRED'] }),
      query('scopeKey', { type: 'string', maxLength: 80 }),
    ],
    response: pageResponse('Rule'),
  }),
);
add(
  'get',
  '/rules/pending/me',
  operation({
    operationId: 'listPendingRules',
    tags: ['Rules'],
    summary: 'List active mandatory rules awaiting acceptance',
    response: listResponse('Rule'),
  }),
);
add(
  'post',
  '/rules',
  operation({
    operationId: 'createRuleDraft',
    tags: ['Rules'],
    summary: 'Create a rule draft version',
    body: ref('RuleWriteRequest'),
    successCode: '201',
    response: itemResponse('Rule'),
  }),
);
add(
  'get',
  '/rules/{id}',
  operation({
    operationId: 'getRule',
    tags: ['Rules'],
    summary: 'Read an accessible rule version',
    parameters: [idParam],
    response: itemResponse('Rule'),
  }),
);
add(
  'patch',
  '/rules/{id}',
  operation({
    operationId: 'updateRuleDraft',
    tags: ['Rules'],
    summary: 'Edit a draft rule version',
    parameters: [idParam],
    body: ref('RuleUpdateRequest'),
    response: itemResponse('Rule'),
  }),
);
add(
  'post',
  '/rules/{id}/archive',
  operation({
    operationId: 'archiveRule',
    tags: ['Rules'],
    summary: 'Archive a rule version and preserve acceptance history',
    parameters: [idParam],
    body: reasonBody,
    response: itemResponse('Rule'),
  }),
);
add(
  'post',
  '/rules/{id}/publish',
  operation({
    operationId: 'publishRule',
    tags: ['Rules'],
    summary: 'Publish a draft and notify affected employees',
    parameters: [idParam],
    response: itemResponse('Rule'),
  }),
);
add(
  'post',
  '/rules/{id}/accept',
  operation({
    operationId: 'acceptRule',
    tags: ['Rules'],
    summary: 'Record immutable acceptance of a published rule',
    parameters: [idParam],
    successCode: '201',
    response: itemResponse('RuleAcceptance'),
  }),
);
add(
  'get',
  '/rules/{id}/acceptances',
  operation({
    operationId: 'getRuleAcceptances',
    tags: ['Rules'],
    summary: 'List accepted and outstanding employees',
    parameters: [idParam],
    response: dataEnvelope(
      objectSchema(
        {
          acceptances: arrayOf(ref('RuleAcceptance')),
          outstanding: arrayOf(ref('EmployeeIdentity')),
        },
        ['acceptances', 'outstanding'],
      ),
    ),
  }),
);

// Employee requests.
add(
  'get',
  '/requests',
  operation({
    operationId: 'listEmployeeRequests',
    tags: ['Requests'],
    summary: 'List self or managed employee requests',
    parameters: [
      ...pagination,
      query('branchId', uuid),
      query('employeeId', uuid),
      query('type', requestKinds),
      query('status', {
        type: 'string',
        enum: ['PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CANCELLED'],
      }),
    ],
    response: pageResponse('EmployeeRequest'),
  }),
);
add(
  'post',
  '/requests',
  operation({
    operationId: 'createEmployeeRequest',
    tags: ['Requests'],
    summary: 'Create an employee request or dispute',
    body: ref('EmployeeRequestWrite'),
    successCode: '201',
    response: itemResponse('EmployeeRequest'),
  }),
);
add(
  'get',
  '/requests/{id}',
  operation({
    operationId: 'getEmployeeRequest',
    tags: ['Requests'],
    summary: 'Get a request with decisions and comments',
    parameters: [idParam],
    response: itemResponse('EmployeeRequest'),
  }),
);
add(
  'post',
  '/requests/{id}/decisions',
  operation({
    operationId: 'decideEmployeeRequest',
    tags: ['Requests'],
    summary: 'Approve or reject an open request',
    parameters: [idParam],
    body: ref('RequestDecisionRequest'),
    successCode: '201',
    response: itemResponse('RequestDecision'),
  }),
);
add(
  'post',
  '/requests/{id}/comments',
  operation({
    operationId: 'commentOnEmployeeRequest',
    tags: ['Requests'],
    summary: 'Add a request comment',
    parameters: [idParam],
    body: ref('RequestCommentRequest'),
    successCode: '201',
    response: itemResponse('RequestComment'),
  }),
);
add(
  'post',
  '/requests/{id}/cancel',
  operation({
    operationId: 'cancelEmployeeRequest',
    tags: ['Requests'],
    summary: 'Cancel an open request',
    parameters: [idParam],
    response: itemResponse('EmployeeRequest'),
  }),
);

// Messaging and notifications.
add(
  'get',
  '/messaging/conversations',
  operation({
    operationId: 'listConversations',
    tags: ['Messaging'],
    summary: 'List the current user’s conversations',
    parameters: pagination,
    response: pageResponse('Conversation'),
  }),
);
add(
  'get',
  '/messaging/conversations/{id}',
  operation({
    operationId: 'getConversation',
    tags: ['Messaging'],
    summary: 'Get a conversation as one of its participants',
    parameters: [idParam],
    response: itemResponse('Conversation'),
  }),
);
add(
  'post',
  '/messaging/conversations',
  operation({
    operationId: 'createConversation',
    tags: ['Messaging'],
    summary: 'Create a scoped direct conversation',
    body: ref('ConversationCreateRequest'),
    successCode: '201',
    response: itemResponse('Conversation'),
  }),
);
add(
  'get',
  '/messaging/conversations/{id}/messages',
  operation({
    operationId: 'listConversationMessages',
    tags: ['Messaging'],
    summary: 'List messages in a conversation',
    parameters: [idParam, ...pagination, query('before', dateTime)],
    response: pageResponse('Message'),
  }),
);
add(
  'post',
  '/messaging/conversations/{id}/messages',
  operation({
    operationId: 'sendConversationMessage',
    tags: ['Messaging'],
    summary: 'Send text or an owned attachment',
    parameters: [idParam],
    body: ref('MessageWriteRequest'),
    successCode: '201',
    response: itemResponse('Message'),
  }),
);
add(
  'post',
  '/messaging/conversations/{id}/read',
  operation({
    operationId: 'markConversationRead',
    tags: ['Messaging'],
    summary: 'Create read receipts for unread messages',
    parameters: [idParam],
    response: dataEnvelope(objectSchema({ read: { type: 'integer', minimum: 0 } }, ['read'])),
  }),
);
add(
  'get',
  '/notifications',
  operation({
    operationId: 'listNotifications',
    tags: ['Notifications'],
    summary: 'List the current user’s notifications',
    parameters: [...pagination, query('unread', { type: 'string', enum: ['true', 'false'] })],
    response: pageResponse('Notification'),
  }),
);
add(
  'get',
  '/notifications/unread-count',
  operation({
    operationId: 'countUnreadNotifications',
    tags: ['Notifications'],
    summary: 'Count unread notifications owned by the current account',
    response: dataEnvelope(objectSchema({ count: unsignedInt }, ['count'])),
  }),
);
add(
  'patch',
  '/notifications/read-all',
  operation({
    operationId: 'markAllNotificationsRead',
    tags: ['Notifications'],
    summary: 'Mark every unread notification as read',
    response: dataEnvelope(objectSchema({ updated: { type: 'integer', minimum: 0 } }, ['updated'])),
  }),
);
add(
  'patch',
  '/notifications/{id}/read',
  operation({
    operationId: 'markNotificationRead',
    tags: ['Notifications'],
    summary: 'Mark one owned notification as read',
    parameters: [idParam],
    response: itemResponse('Notification'),
  }),
);

// Personal journal.
add(
  'get',
  '/journal',
  operation({
    operationId: 'listJournalEntries',
    tags: ['Journal'],
    summary: 'List private journal entries owned by the current administrator',
    parameters: [
      ...pagination,
      query('from', date),
      query('to', date),
      query('tag', { type: 'string', maxLength: 50 }),
    ],
    response: pageResponse('JournalEntry'),
  }),
);
add(
  'post',
  '/journal',
  operation({
    operationId: 'createJournalEntry',
    tags: ['Journal'],
    summary: 'Create a private journal entry',
    body: ref('JournalWriteRequest'),
    successCode: '201',
    response: itemResponse('JournalEntry'),
  }),
);
add(
  'get',
  '/journal/{id}',
  operation({
    operationId: 'getJournalEntry',
    tags: ['Journal'],
    summary: 'Get one owned journal entry',
    parameters: [idParam],
    response: itemResponse('JournalEntry'),
  }),
);
add(
  'patch',
  '/journal/{id}',
  operation({
    operationId: 'updateJournalEntry',
    tags: ['Journal'],
    summary: 'Update one owned journal entry',
    parameters: [idParam],
    body: ref('JournalUpdateRequest'),
    response: itemResponse('JournalEntry'),
  }),
);
add(
  'delete',
  '/journal/{id}',
  operation({
    operationId: 'deleteJournalEntry',
    tags: ['Journal'],
    summary: 'Archive one owned journal entry',
    parameters: [idParam],
    successCode: '204',
  }),
);
add(
  'post',
  '/journal/{id}/restore',
  operation({
    operationId: 'restoreJournalEntry',
    tags: ['Journal'],
    summary: 'Restore an archived journal entry owned by the current account',
    parameters: [idParam],
    response: itemResponse('JournalEntry'),
  }),
);

// Reports and audit.
const reportTypes = [
  'attendance',
  'working-hours',
  'time-balance',
  'compensation',
  'cargo-operations',
  'payroll',
  'fines',
  'bonuses',
  'advances',
  'absence',
  'payments',
  'employees',
  'audit',
  'administrator-activity',
  'rules-acceptance',
  'branch-analytics',
];
const reportResponse = dataEnvelope({
  anyOf: [
    'AttendanceReportRow',
    'BranchAnalyticsReportRow',
    'BalanceReportRow',
    'CompensationAllocation',
    'CargoOperation',
    'PayrollReportRow',
    'LedgerReportRow',
    'RuleAcceptanceReportRow',
    'EmployeesReportRow',
    'AuditReportRow',
  ].map((name) => arrayOf(ref(name))),
});
add(
  'get',
  '/reports/{type}',
  operation({
    operationId: 'exportReport',
    tags: ['Reports'],
    summary: 'Generate a scoped JSON, CSV, XLSX, or PDF report',
    parameters: [
      path('type', { type: 'string', enum: reportTypes }),
      query('branchId', uuid, true),
      query('from', date, true),
      query('to', date, true),
      query('employeeId', uuid),
      query('groupId', uuid),
      query('administratorId', uuid),
      query('workMode', { type: 'string', enum: ['STANDARD', 'CARGO'] }),
      query('status', { type: 'string', maxLength: 60 }),
      query('format', { type: 'string', enum: ['json', 'csv', 'xlsx', 'pdf'], default: 'json' }),
    ],
    responses: {
      '200': {
        description:
          'Report in the selected representation. For JSON, the requested report type determines the data columns.',
        headers: {
          'Content-Disposition': {
            schema: textValue,
            description: 'Filename for CSV, XLSX, and PDF downloads.',
          },
        },
        content: {
          'application/json': { schema: reportResponse },
          'text/csv': { schema: textValue },
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
            schema: { type: 'string', format: 'binary' },
          },
          'application/pdf': { schema: { type: 'string', format: 'binary' } },
        },
      },
    },
  }),
);
add(
  'get',
  '/audit',
  operation({
    operationId: 'listAuditLogs',
    tags: ['Audit'],
    summary: 'Search the immutable audit log',
    parameters: [
      ...pagination,
      query('branchId', uuid),
      query('actorId', uuid),
      query('action', { type: 'string', maxLength: 120 }),
      query('entityType', { type: 'string', maxLength: 120 }),
      query('entityId', { type: 'string', maxLength: 160 }),
      query('from', dateTime),
      query('to', dateTime),
    ],
    response: pageResponse('AuditLog'),
  }),
);
add(
  'get',
  '/audit/{id}',
  operation({
    operationId: 'getAuditLog',
    tags: ['Audit'],
    summary: 'Get one scoped audit event',
    parameters: [idParam],
    response: itemResponse('AuditLog'),
  }),
);

// Settings, announcements, files, dashboard, and public distribution.
add(
  'get',
  '/settings/late-fines/{branchId}',
  operation({
    operationId: 'listLateFinePolicies',
    tags: ['Settings'],
    summary: 'List effective-dated late-fine policies',
    parameters: [path('branchId')],
    response: listResponse('LateFinePolicy'),
  }),
);
add(
  'post',
  '/settings/late-fines/{branchId}',
  operation({
    operationId: 'createLateFinePolicy',
    tags: ['Settings'],
    summary: 'Create a new effective-dated late-fine policy',
    parameters: [path('branchId')],
    body: ref('LateFinePolicyRequest'),
    successCode: '201',
    response: itemResponse('LateFinePolicy'),
  }),
);
add(
  'get',
  '/settings',
  operation({
    operationId: 'getEffectiveSettings',
    tags: ['Settings'],
    summary: 'Resolve effective company, branch, and employee settings',
    parameters: [query('asOf', date, true), query('branchId', uuid), query('employeeId', uuid)],
    response: dataEnvelope(ref('SettingsValues')),
  }),
);
add(
  'post',
  '/settings',
  operation({
    operationId: 'createSettingsVersion',
    tags: ['Settings'],
    summary: 'Create an effective-dated settings version',
    body: ref('SettingsVersionRequest'),
    successCode: '201',
    response: itemResponse('SettingVersion'),
  }),
);
add(
  'get',
  '/settings/versions',
  operation({
    operationId: 'listSettingVersions',
    tags: ['Settings'],
    summary: 'List historical configuration versions in the selected scope',
    parameters: [query('branchId', uuid), query('employeeId', uuid)],
    response: listResponse('SettingVersion'),
  }),
);
add(
  'get',
  '/announcements',
  operation({
    operationId: 'listAnnouncements',
    tags: ['Announcements'],
    summary: 'List announcements visible to the current account',
    parameters: [
      ...pagination,
      query(
        'includeArchived',
        { type: 'string', enum: ['true', 'false'], default: 'false' },
        false,
        'Archived content requires announcement-management authority.',
      ),
    ],
    response: pageResponse('Announcement'),
  }),
);
add(
  'post',
  '/announcements',
  operation({
    operationId: 'publishAnnouncement',
    tags: ['Announcements'],
    summary: 'Publish a scoped announcement and notify recipients',
    body: ref('AnnouncementWriteRequest'),
    successCode: '201',
    response: itemResponse('Announcement'),
  }),
);
add(
  'patch',
  '/announcements/{id}',
  operation({
    operationId: 'updateAnnouncement',
    tags: ['Announcements'],
    summary: 'Update the content, attachments, or pinned state of an announcement',
    parameters: [idParam],
    body: ref('AnnouncementUpdateRequest'),
    response: itemResponse('Announcement'),
  }),
);
add(
  'post',
  '/announcements/{id}/archive',
  operation({
    operationId: 'archiveAnnouncement',
    tags: ['Announcements'],
    summary: 'Archive an announcement and unpin its notification',
    parameters: [idParam],
    body: reasonBody,
    response: itemResponse('Announcement'),
  }),
);
add(
  'post',
  '/announcements/{id}/restore',
  operation({
    operationId: 'restoreAnnouncement',
    tags: ['Announcements'],
    summary: 'Restore an archived announcement',
    parameters: [idParam],
    body: reasonBody,
    response: itemResponse('Announcement'),
  }),
);
add(
  'post',
  '/files',
  operation({
    operationId: 'uploadFile',
    tags: ['Files'],
    summary: 'Upload an authenticated bounded attachment',
    body: ref('FileUploadRequest'),
    successCode: '201',
    response: itemResponse('StoredFile'),
  }),
);
add(
  'get',
  '/files/{id}',
  operation({
    operationId: 'downloadFile',
    tags: ['Files'],
    summary: 'Download an owned or attachment-scoped file',
    parameters: [idParam],
    responses: {
      '200': {
        description: 'Attachment bytes.',
        headers: { 'Content-Disposition': { schema: { type: 'string' } } },
        content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } },
      },
    },
  }),
);
add(
  'get',
  '/dashboard',
  operation({
    operationId: 'getDashboard',
    tags: ['Dashboard'],
    summary: 'Get the role- and permission-scoped dashboard',
    parameters: [query('branchId', uuid), query('date', date)],
    response: dataEnvelope(ref('Dashboard')),
  }),
);
add(
  'get',
  '/distribution',
  operation({
    operationId: 'getDistributionInfo',
    tags: ['Distribution'],
    summary: 'Get Android and iPhone installation metadata',
    response: dataEnvelope(ref('DistributionInfo')),
    public: true,
  }),
);

export const openApiDocument = {
  openapi: '3.1.0',
  info: {
    title: 'Journal (HAMROH CARGO) API',
    version: '2.0.0',
    description:
      'Workforce, attendance, schedule, compensation, payroll, rules, requests, messaging, journal, and audit API. Monetary values use integer minor units and durations use integer minutes. Calendar-date inputs use YYYY-MM-DD. Persisted timestamps and dates are serialized as ISO 8601 date-times.',
  },
  servers: [{ url: '/api/v1', description: 'Version 1 REST API' }],
  security: [{ bearerAuth: [] }],
  tags: [
    'Service',
    'Auth',
    'Branches',
    'Administrators',
    'Employees',
    'Groups',
    'Schedules',
    'Attendance',
    'Holidays',
    'Time balances',
    'Compensation',
    'Payroll',
    'Rules',
    'Requests',
    'Messaging',
    'Notifications',
    'Journal',
    'Reports',
    'Audit',
    'Settings',
    'Announcements',
    'Files',
    'Dashboard',
    'Distribution',
  ].map((name) => ({ name })),
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas,
  },
  paths,
};
