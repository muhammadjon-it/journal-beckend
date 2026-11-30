import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { administratorsRouter } from '../../src/modules/administrators/administrators.router.js';
import { announcementsRouter } from '../../src/modules/announcements/announcements.router.js';
import { attendanceRouter } from '../../src/modules/attendance/attendance.routes.js';
import { auditRouter } from '../../src/modules/audit/audit.router.js';
import { authRouter } from '../../src/modules/auth/auth.routes.js';
import { branchesRouter } from '../../src/modules/branches/branches.router.js';
import { compensationRouter } from '../../src/modules/compensation/compensation.routes.js';
import { dashboardRouter } from '../../src/modules/dashboard/dashboard.router.js';
import { distributionRouter } from '../../src/modules/distribution/distribution.router.js';
import { employeesRouter } from '../../src/modules/employees/employees.router.js';
import { filesRouter } from '../../src/modules/files/files.router.js';
import { groupsRouter } from '../../src/modules/groups/groups.router.js';
import { healthRouter } from '../../src/modules/health/health.routes.js';
import { holidaysRouter } from '../../src/modules/holidays/holidays.router.js';
import { journalRouter } from '../../src/modules/journal/journal.router.js';
import { messagingRouter } from '../../src/modules/messaging/messaging.router.js';
import { notificationsRouter } from '../../src/modules/notifications/notifications.router.js';
import { payrollRouter } from '../../src/modules/payroll/payroll.routes.js';
import { reportsRouter } from '../../src/modules/reports/reports.routes.js';
import { requestsRouter } from '../../src/modules/requests/requests.router.js';
import { rulesRouter } from '../../src/modules/rules/rules.router.js';
import { schedulesRouter } from '../../src/modules/schedules/schedules.router.js';
import { settingsRouter } from '../../src/modules/settings/settings.router.js';
import { timeBalanceRouter } from '../../src/modules/time-balance/time-balance.routes.js';
import { openApiDocument } from '../../src/docs/openapi.js';

const httpMethods = ['get', 'post', 'put', 'patch', 'delete'] as const;
type HttpMethod = (typeof httpMethods)[number];

interface ExpressRouteLayer {
  route?: {
    path: string | string[];
    methods: Record<string, boolean>;
  };
}

interface OpenApiMediaType {
  schema?: unknown;
}

interface OpenApiResponse {
  $ref?: string;
  description?: string;
  content?: Record<string, OpenApiMediaType>;
}

interface OpenApiOperation {
  operationId?: string;
  tags?: string[];
  security?: unknown[];
  servers?: Array<{ url?: string }>;
  parameters?: Array<{ name?: string; in?: string; required?: boolean }>;
  requestBody?: {
    required?: boolean;
    content?: Record<string, OpenApiMediaType>;
  };
  responses?: Record<string, OpenApiResponse>;
}

interface OpenApiPathItem {
  parameters?: Array<{ name?: string; in?: string; required?: boolean }>;
  get?: OpenApiOperation;
  post?: OpenApiOperation;
  put?: OpenApiOperation;
  patch?: OpenApiOperation;
  delete?: OpenApiOperation;
}

interface OpenApiShape {
  openapi: string;
  tags?: Array<{ name?: string }>;
  paths: Record<string, OpenApiPathItem>;
  components?: {
    schemas?: Record<string, unknown>;
    responses?: Record<string, OpenApiResponse>;
  };
}

const document = openApiDocument as unknown as OpenApiShape;

const routerMounts: ReadonlyArray<readonly [string, unknown]> = [
  ['/health', healthRouter],
  ['/auth', authRouter],
  ['/distribution', distributionRouter],
  ['/branches', branchesRouter],
  ['/administrators', administratorsRouter],
  ['/employees', employeesRouter],
  ['/groups', groupsRouter],
  ['/schedules', schedulesRouter],
  ['/attendance', attendanceRouter],
  ['/holidays', holidaysRouter],
  ['/time-balances', timeBalanceRouter],
  ['/compensation', compensationRouter],
  ['/payroll', payrollRouter],
  ['/rules', rulesRouter],
  ['/requests', requestsRouter],
  ['/messaging', messagingRouter],
  ['/notifications', notificationsRouter],
  ['/journal', journalRouter],
  ['/reports', reportsRouter],
  ['/audit', auditRouter],
  ['/settings', settingsRouter],
  ['/announcements', announcementsRouter],
  ['/files', filesRouter],
  ['/dashboard', dashboardRouter],
];

const operationsRequiringJsonBodies = new Set([
  'POST /auth/login',
  'POST /auth/refresh',
  'POST /auth/logout',
  'POST /auth/change-password',
  'POST /branches',
  'PATCH /branches/{id}',
  'POST /branches/{id}/archive',
  'POST /branches/{id}/restore',
  'POST /administrators',
  'PATCH /administrators/{id}',
  'PUT /administrators/{id}/authority',
  'PUT /administrators/{id}/employees',
  'POST /administrators/{id}/reset-password',
  'POST /administrators/{id}/archive',
  'POST /administrators/{id}/block',
  'POST /administrators/{id}/suspend',
  'POST /administrators/{id}/unblock',
  'POST /administrators/{id}/restore',
  'POST /employees',
  'PATCH /employees/{id}',
  'POST /employees/{id}/block',
  'POST /employees/{id}/unblock',
  'POST /employees/{id}/suspend',
  'POST /employees/{id}/archive',
  'POST /employees/{id}/restore',
  'POST /employees/{id}/transfer',
  'POST /employees/{id}/reset-password',
  'PUT /employees/{id}/administrators',
  'POST /employees/{id}/salary',
  'POST /employees/{id}/schedule',
  'POST /groups',
  'PATCH /groups/{id}',
  'POST /groups/{id}/memberships',
  'POST /schedules',
  'PUT /schedules/{id}/days',
  'POST /schedules/{id}/versions',
  'POST /schedules/assignments',
  'POST /attendance',
  'POST /attendance/bulk',
  'PATCH /attendance/bulk',
  'POST /attendance/bulk/approve',
  'PATCH /attendance/{id}',
  'POST /holidays',
  'POST /holidays/{id}/cancel',
  'POST /holidays/weekly-days-off',
  'POST /holidays/weekly-days-off/{id}/end',
  'POST /compensation/periods/{periodId}/rebuild',
  'POST /payroll/periods/generate',
  'POST /payroll/periods/{id}/settle',
  'POST /payroll/periods/{id}/close',
  'POST /payroll/periods/{id}/corrections',
  'POST /payroll/salary-changes',
  'POST /payroll/bonuses',
  'POST /payroll/advances',
  'POST /payroll/payments',
  'POST /payroll/fines/manual',
  'POST /payroll/fines/{id}/waive',
  'POST /payroll/ledger',
  'POST /payroll/ledger/{id}/reverse',
  'POST /rules',
  'PATCH /rules/{id}',
  'POST /rules/{id}/archive',
  'POST /requests',
  'POST /requests/{id}/decisions',
  'POST /requests/{id}/comments',
  'POST /messaging/conversations',
  'POST /messaging/conversations/{id}/messages',
  'POST /journal',
  'PATCH /journal/{id}',
  'POST /settings/late-fines/{branchId}',
  'POST /settings',
  'POST /announcements',
  'PATCH /announcements/{id}',
  'POST /announcements/{id}/archive',
  'POST /announcements/{id}/restore',
  'POST /files',
]);

function openApiPath(expressPath: string): string {
  return expressPath.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

function mountedOperations(): Array<{ method: HttpMethod; path: string }> {
  const operations: Array<{ method: HttpMethod; path: string }> = [{ method: 'get', path: '/' }];
  for (const [basePath, routerValue] of routerMounts) {
    const router = routerValue as { stack: ExpressRouteLayer[] };
    for (const layer of router.stack) {
      if (!layer.route) continue;
      const routePaths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const routePath of routePaths) {
        const path = openApiPath(`${basePath}${routePath === '/' ? '' : routePath}`);
        for (const method of httpMethods) {
          if (layer.route.methods[method]) operations.push({ method, path });
        }
      }
    }
  }
  return operations;
}

function resolveResponse(response: OpenApiResponse): OpenApiResponse {
  if (!response.$ref) return response;
  const name = response.$ref.match(/^#\/components\/responses\/(.+)$/)?.[1];
  expect(name, `Unsupported response reference ${response.$ref}`).toBeTruthy();
  const resolved = name ? document.components?.responses?.[name] : undefined;
  expect(resolved, `Missing response component ${String(name)}`).toBeDefined();
  return resolved!;
}

function expectConcreteSchema(schema: unknown, context: string): void {
  expect(schema, `${context} is missing a schema`).toBeDefined();
  expect(typeof schema, `${context} schema must be an object`).toBe('object');
  expect(
    Object.keys(schema as object).length,
    `${context} schema must not be empty`,
  ).toBeGreaterThan(0);
}

describe('OpenAPI coverage', () => {
  it('documents every mounted API router operation', () => {
    const actual = mountedOperations();
    expect(actual.length).toBeGreaterThanOrEqual(112);
    const missing = actual
      .filter(({ method, path }) => !document.paths[path]?.[method])
      .map(({ method, path }) => `${method.toUpperCase()} ${path}`);
    expect(missing, 'Every mounted route must be represented in OpenAPI').toEqual([]);
    const actualKeys = new Set(actual.map(({ method, path }) => `${method.toUpperCase()} ${path}`));
    const extra = Object.entries(document.paths)
      .flatMap(([path, operations]) =>
        httpMethods
          .filter((method) => operations[method])
          .map((method) => `${method.toUpperCase()} ${path}`),
      )
      .filter((key) => !actualKeys.has(key));
    expect(extra, 'Every documented operation must be mounted').toEqual([]);

    expect(document.paths['/payroll/periods']?.post).toBeUndefined();
    expect(document.paths['/payroll/periods/generate']?.post).toBeDefined();
  });

  it('keeps non-GET/POST, time-balance, and compensation operations visible', () => {
    expect(document.paths['/attendance/{id}']?.patch).toBeDefined();
    expect(document.paths['/employees/{id}/administrators']?.put).toBeDefined();
    expect(document.paths['/journal/{id}']?.delete).toBeDefined();
    expect(document.paths['/time-balances/employees/{employeeId}']?.get).toBeDefined();
    expect(document.paths['/compensation/periods/{periodId}']?.get).toBeDefined();
    expect(document.paths['/compensation/periods/{periodId}/rebuild']?.post).toBeDefined();

    const tags = new Set(document.tags?.map((tag) => tag.name));
    expect(tags).toContain('Time balances');
    expect(tags).toContain('Compensation');
  });

  it('keeps the human-readable endpoint inventory in sync', () => {
    const inventoryFile = new URL('../../../../docs/ENDPOINTS.md', import.meta.url);
    const inventory = readFileSync(inventoryFile, 'utf8');
    const rows = [...inventory.matchAll(/^\| (GET|POST|PUT|PATCH|DELETE) \| `([^`]+)` \|/gm)].map(
      ([, method, path]) => `${method} ${path}`,
    );
    const contract = Object.entries(document.paths).flatMap(([path, item]) =>
      httpMethods.flatMap((method) => {
        const operation = item[method];
        if (!operation) return [];
        const prefix = operation.servers?.[0]?.url === '/' ? '' : '/api/v1';
        return [`${method.toUpperCase()} ${prefix}${path}`];
      }),
    );
    expect(rows.sort()).toEqual(contract.sort());
  });

  it('provides tagged operations, path parameters, status codes, and concrete schemas', () => {
    expect(document.openapi).toBe('3.1.0');
    expect(Object.keys(document.components?.schemas ?? {}).length).toBeGreaterThanOrEqual(25);

    const ids = new Set<string>();
    const tags = new Set(document.tags?.map((tag) => tag.name));
    for (const [path, pathItem] of Object.entries(document.paths)) {
      for (const method of httpMethods) {
        const operation = pathItem[method];
        if (!operation) continue;

        expect(
          operation.tags?.length,
          `${method.toUpperCase()} ${path} needs a tag`,
        ).toBeGreaterThan(0);
        for (const tag of operation.tags ?? []) expect(tags.has(tag)).toBe(true);
        expect(
          operation.operationId,
          `${method.toUpperCase()} ${path} needs an operation ID`,
        ).toBeTruthy();
        expect(ids.has(operation.operationId!), 'Operation IDs must be unique').toBe(false);
        ids.add(operation.operationId!);
        const parameters = [...(pathItem.parameters ?? []), ...(operation.parameters ?? [])];
        for (const parameterName of [...path.matchAll(/\{([^}]+)\}/g)].map((match) => match[1])) {
          expect(
            parameters.some(
              (parameter) =>
                parameter.name === parameterName &&
                parameter.in === 'path' &&
                parameter.required === true,
            ),
            `${method.toUpperCase()} ${path} must declare required path parameter ${String(parameterName)}`,
          ).toBe(true);
        }

        const responses = operation.responses ?? {};
        expect(
          Object.keys(responses).length,
          `${method.toUpperCase()} ${path} needs responses`,
        ).toBeGreaterThan(0);
        const success = Object.entries(responses).find(([status]) => /^2\d\d$/.test(status));
        expect(success, `${method.toUpperCase()} ${path} needs a 2xx response`).toBeDefined();
        if (success && success[0] !== '204') {
          const resolved = resolveResponse(success[1]);
          expect(
            Object.keys(resolved.content ?? {}).length,
            `${method.toUpperCase()} ${path} needs success content`,
          ).toBeGreaterThan(0);
          for (const [mediaType, media] of Object.entries(resolved.content ?? {})) {
            expectConcreteSchema(
              media.schema,
              `${method.toUpperCase()} ${path} ${mediaType} response`,
            );
          }
        }

        for (const [mediaType, media] of Object.entries(operation.requestBody?.content ?? {})) {
          expectConcreteSchema(
            media.schema,
            `${method.toUpperCase()} ${path} ${mediaType} request`,
          );
        }

        const operationKey = `${method.toUpperCase()} ${path}`;
        if (operationsRequiringJsonBodies.has(operationKey)) {
          expect(
            operation.requestBody?.required,
            `${operationKey} request body must be required`,
          ).toBe(true);
          expectConcreteSchema(
            operation.requestBody?.content?.['application/json']?.schema,
            `${operationKey} application/json request`,
          );
        }
      }
    }
  });

  it('resolves schema references in the API contract', () => {
    const scan = (value: unknown) => {
      if (value === null || typeof value !== 'object') return;
      if ('$ref' in value) {
        const match =
          typeof value.$ref === 'string' && /^#\/components\/schemas\/([^/]+)$/.exec(value.$ref);
        expect(match, `Unexpected or external reference ${String(value.$ref)}`).toBeTruthy();
        if (match) {
          expect(
            document.components?.schemas?.[match[1]!],
            `Missing schema ${match[1]}`,
          ).toBeDefined();
        }
      }
      for (const child of Object.values(value)) scan(child);
    };
    scan(document);
  });

  it('marks all unauthenticated operations as public', () => {
    for (const [method, path] of [
      ['post', '/auth/login'],
      ['post', '/auth/refresh'],
      ['post', '/auth/logout'],
      ['get', '/distribution'],
      ['get', '/'],
      ['get', '/health/live'],
      ['get', '/health/ready'],
    ] as const) {
      expect(
        document.paths[path]?.[method]?.security,
        `${method.toUpperCase()} ${path} must be public`,
      ).toEqual([]);
    }
  });
});
