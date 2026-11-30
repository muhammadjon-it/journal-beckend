import { Router } from 'express';

import { env } from '../../config/env.js';
import { sendData } from '../../shared/http.js';

export const distributionRouter = Router();
distributionRouter.get('/', (_request, response) => sendData(response, {
  apiBasePath: '/api/v1',
  version: env.APP_VERSION,
  webUrl: env.WEB_APP_URL ?? null,
  installationUrl: env.UNIVERSAL_INSTALL_URL ?? null,
  android: { format: 'signed APK', downloadUrl: env.ANDROID_APK_URL ?? null, version: env.ANDROID_VERSION ?? null },
  iphone: { format: 'PWA', url: env.WEB_APP_URL ?? null, instructions: 'Open the web app in Safari, tap Share, then Add to Home Screen.' },
}));
