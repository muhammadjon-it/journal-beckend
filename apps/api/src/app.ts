import compression from 'compression';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';

import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { openApiDocument } from './docs/openapi.js';
import { authenticate, enforceOnboardingGate } from './middleware/authentication.js';
import { errorHandler } from './middleware/error-handler.js';
import { notFound } from './middleware/not-found.js';
import { requestContext } from './middleware/request-context.js';
import { announcementsRouter } from './modules/announcements/announcements.router.js';
import { administratorsRouter } from './modules/administrators/administrators.router.js';
import { distributionRouter } from './modules/distribution/distribution.router.js';
import { filesRouter } from './modules/files/files.router.js';
import { settingsRouter } from './modules/settings/settings.router.js';
import { ApiError } from './shared/api-error.js';
import { attendanceRouter } from './modules/attendance/attendance.routes.js';
import { compensationRouter } from './modules/compensation/compensation.routes.js';
import { groupsRouter } from './modules/groups/groups.router.js';
import { dashboardRouter } from './modules/dashboard/dashboard.router.js';
import { holidaysRouter } from './modules/holidays/holidays.router.js';
import { auditRouter } from './modules/audit/audit.router.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { branchesRouter } from './modules/branches/branches.router.js';
import { employeesRouter } from './modules/employees/employees.router.js';
import { healthRouter } from './modules/health/health.routes.js';
import { journalRouter } from './modules/journal/journal.router.js';
import { messagingRouter } from './modules/messaging/messaging.router.js';
import { notificationsRouter } from './modules/notifications/notifications.router.js';
import { payrollRouter } from './modules/payroll/payroll.routes.js';
import { reportsRouter } from './modules/reports/reports.routes.js';
import { requestsRouter } from './modules/requests/requests.router.js';
import { rulesRouter } from './modules/rules/rules.router.js';
import { schedulesRouter } from './modules/schedules/schedules.router.js';
import { timeBalanceRouter } from './modules/time-balance/time-balance.routes.js';

export const app = express();

app.set('trust proxy', env.TRUST_PROXY);
app.disable('x-powered-by');
app.use(requestContext);
app.use(
  pinoHttp({
    logger,
    genReqId: (_request, response) => String(response.getHeader('x-request-id')),
    serializers: {
      req: (request: { id: string; method: string; url?: string }) => ({
        id: request.id, method: request.method, path: request.url?.split('?')[0],
      }),
    },
  }),
);
app.use(helmet());
app.use(
  cors({
    credentials: true,
    origin(origin, callback) {
      if (!origin || env.corsOrigins.includes(origin)) callback(null, true);
      else callback(ApiError.forbidden('Origin is not allowed by CORS'));
    },
  }),
);
app.use(compression());
app.use('/api/v1/files', express.json({ limit: '7mb' }));
app.use(express.json({ limit: '1mb' }));
app.use(
  rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    limit: env.RATE_LIMIT_MAX,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  }),
);

app.get('/', (_request, response) => {
  response.json({
    data: {
      name: 'Journal API',
      version: '0.1.0',
      health: '/health/ready',
      docs: '/docs',
    },
  });
});
app.use('/health', healthRouter);
app.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiDocument));
app.get('/openapi.json', (_request, response) => response.json(openApiDocument));

const authLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.AUTH_RATE_LIMIT_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
});
app.use('/api/v1/auth', authLimiter, authRouter);
app.use('/api/v1/distribution', distributionRouter);
app.use('/api/v1', authenticate, enforceOnboardingGate);
app.use('/api/v1/branches', branchesRouter);
app.use('/api/v1/administrators', administratorsRouter);
app.use('/api/v1/employees', employeesRouter);
app.use('/api/v1/schedules', schedulesRouter);
app.use('/api/v1/attendance', attendanceRouter);
app.use('/api/v1/compensation', compensationRouter);
app.use('/api/v1/groups', groupsRouter);
app.use('/api/v1/dashboard', dashboardRouter);
app.use('/api/v1/holidays', holidaysRouter);
app.use('/api/v1/time-balances', timeBalanceRouter);
app.use('/api/v1/payroll', payrollRouter);
app.use('/api/v1/rules', rulesRouter);
app.use('/api/v1/requests', requestsRouter);
app.use('/api/v1/messaging', messagingRouter);
app.use('/api/v1/notifications', notificationsRouter);
app.use('/api/v1/journal', journalRouter);
app.use('/api/v1/reports', reportsRouter);
app.use('/api/v1/audit', auditRouter);
app.use('/api/v1/settings', settingsRouter);
app.use('/api/v1/announcements', announcementsRouter);
app.use('/api/v1/files', filesRouter);

app.use(notFound);
app.use(errorHandler);
