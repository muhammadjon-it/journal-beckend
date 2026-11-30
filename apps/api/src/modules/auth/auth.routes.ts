import { Router } from 'express';
import type { Request } from 'express';

import { authenticate } from '../../middleware/authentication.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../shared/async-handler.js';
import { sendData } from '../../shared/http.js';
import {
  changePasswordSchema,
  loginSchema,
  refreshSchema,
  sessionIdSchema,
} from './auth.schemas.js';
import {
  changePassword,
  getCurrentUser,
  listSessions,
  login,
  logout,
  logoutAll,
  rotateRefreshToken,
  revokeSession,
} from './auth.service.js';

export const authRouter = Router();

const requestMetadata = (request: Request) => {
  const ipAddress = request.ip;
  const userAgent = request.header('user-agent');
  return {
    ...(ipAddress === undefined ? {} : { ipAddress }),
    ...(userAgent === undefined ? {} : { userAgent }),
  };
};

authRouter.post(
  '/login',
  validate('body', loginSchema),
  asyncHandler(async (request, response) => {
    const result = await login(request.body, requestMetadata(request));
    return sendData(response, result);
  }),
);

authRouter.post(
  '/refresh',
  validate('body', refreshSchema),
  asyncHandler(async (request, response) => {
    const result = await rotateRefreshToken(request.body.refreshToken, requestMetadata(request));
    return sendData(response, result);
  }),
);

authRouter.post(
  '/logout',
  validate('body', refreshSchema),
  asyncHandler(async (request, response) => {
    await logout(request.body.refreshToken);
    return response.status(204).send();
  }),
);

authRouter.post('/logout-all', authenticate, asyncHandler(async (request, response) => {
  await logoutAll(request.auth!.userId);
  return response.status(204).send();
}));

authRouter.get(
  '/me',
  authenticate,
  asyncHandler(async (request, response) =>
    sendData(response, await getCurrentUser(request.auth!.userId)),
  ),
);

authRouter.post(
  '/change-password',
  authenticate,
  validate('body', changePasswordSchema),
  asyncHandler(async (request, response) => {
    await changePassword(
      request.auth!.userId,
      request.body.currentPassword,
      request.body.newPassword,
    );
    return response.status(204).send();
  }),
);

authRouter.get(
  '/sessions',
  authenticate,
  asyncHandler(async (request, response) =>
    sendData(response, await listSessions(request.auth!.userId)),
  ),
);

authRouter.delete(
  '/sessions/:familyId',
  authenticate,
  validate('params', sessionIdSchema),
  asyncHandler(async (request, response) => {
    const { familyId } = sessionIdSchema.parse(request.params);
    await revokeSession(request.auth!.userId, familyId);
    return response.status(204).send();
  }),
);
