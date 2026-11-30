import type { Server as HttpServer } from 'node:http';

import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { z } from 'zod';

import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { prisma } from './database/prisma.js';

type Ack = (result: { ok: true; data?: unknown } | { ok: false; error: string }) => void;

interface ClientEvents {
  'message:send': (payload: unknown, acknowledge: Ack) => void;
  'conversation:read': (payload: unknown, acknowledge: Ack) => void;
}

interface ServerEvents {
  'message:new': (message: unknown) => void;
}

interface SocketData {
  userId: string;
}

const messageSchema = z.object({
  conversationId: z.string().uuid(),
  body: z.string().min(1).max(10_000),
});
const readSchema = z.object({ conversationId: z.string().uuid() });

export function createRealtimeServer(httpServer: HttpServer) {
  const io = new Server<ClientEvents, ServerEvents, Record<string, never>, SocketData>(httpServer, {
    cors: { origin: env.corsOrigins, credentials: true },
    transports: ['websocket', 'polling'],
  });

  io.use(async (socket, next) => {
    try {
      const tokenFromAuth = socket.handshake.auth.token;
      const token =
        typeof tokenFromAuth === 'string'
          ? tokenFromAuth
          : socket.handshake.headers.authorization?.replace(/^Bearer\s+/i, '');
      if (!token) throw new Error('Authentication required');
      const payload = jwt.verify(token, env.JWT_ACCESS_SECRET, {
        algorithms: ['HS256'],
        issuer: 'journal-api',
        audience: 'journal-clients',
      });
      if (typeof payload === 'string' || typeof payload.sub !== 'string' || payload.type !== 'access') {
        throw new Error('Invalid access token');
      }
      const user = await prisma.user.findUnique({ where: { id: payload.sub }, select: { status: true } });
      if (!user || user.status !== 'ACTIVE') throw new Error('Account is not active');
      socket.data.userId = payload.sub;
      next();
    } catch (error) {
      next(error instanceof Error ? error : new Error('Authentication failed'));
    }
  });

  io.on('connection', (socket) => {
    void prisma.conversationParticipant
      .findMany({ where: { userId: socket.data.userId }, select: { conversationId: true } })
      .then((memberships) => {
        for (const membership of memberships) void socket.join(`conversation:${membership.conversationId}`);
      })
      .catch((error: unknown) => logger.error({ error }, 'Failed to join chat rooms'));

    socket.on('message:send', (payload, acknowledge) => {
      void (async () => {
        const input = messageSchema.parse(payload);
        const membership = await prisma.conversationParticipant.findUnique({
          where: {
            conversationId_userId: {
              conversationId: input.conversationId,
              userId: socket.data.userId,
            },
          },
        });
        if (!membership) throw new Error('Conversation access denied');
        const message = await prisma.message.create({
          data: {
            conversationId: input.conversationId,
            senderId: socket.data.userId,
            body: input.body,
          },
          include: { sender: { select: { id: true, email: true, employee: true } } },
        });
        await prisma.conversation.update({
          where: { id: input.conversationId },
          data: { updatedAt: new Date() },
        });
        io.to(`conversation:${input.conversationId}`).emit('message:new', message);
        acknowledge({ ok: true, data: message });
      })().catch((error: unknown) => {
        logger.warn({ error, userId: socket.data.userId }, 'Realtime message rejected');
        acknowledge({ ok: false, error: error instanceof Error ? error.message : 'Message failed' });
      });
    });

    socket.on('conversation:read', (payload, acknowledge) => {
      void (async () => {
        const input = readSchema.parse(payload);
        const updated = await prisma.conversationParticipant.updateMany({
          where: { conversationId: input.conversationId, userId: socket.data.userId },
          data: { lastReadAt: new Date() },
        });
        if (updated.count === 0) throw new Error('Conversation access denied');
        acknowledge({ ok: true });
      })().catch((error: unknown) => {
        acknowledge({ ok: false, error: error instanceof Error ? error.message : 'Update failed' });
      });
    });
  });

  return io;
}
