import pino from 'pino';

import { env } from './env.js';

export const logger = pino({
  level: env.LOG_LEVEL,
  base: { service: 'journal-api', environment: env.NODE_ENV },
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'password',
      'passwordHash',
      'refreshToken',
      '*.password',
      '*.passwordHash',
      '*.refreshToken',
    ],
    censor: '[REDACTED]',
  },
});
