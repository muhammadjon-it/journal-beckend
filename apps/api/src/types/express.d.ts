import type { AuthContext } from '../middleware/authentication.js';

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
      requestId: string;
    }
  }
}

export {};
