import type { Response } from 'express';

export function sendData<T>(response: Response, data: T, statusCode = 200): Response {
  return response.status(statusCode).json({ data });
}

export function sendPage<T>(
  response: Response,
  data: T[],
  meta: { page: number; pageSize: number; total: number; totalPages: number },
): Response {
  return response.json({ data, meta });
}
