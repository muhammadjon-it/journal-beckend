import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { app } from '../../src/app.js';

describe('HTTP smoke tests', () => {
  it('serves liveness and the OpenAPI document', async () => {
    await request(app).get('/health/live').expect(200, { data: { status: 'ok', service: 'journal-api' } });
    await request(app).get('/openapi.json').expect(200).expect('Content-Type', /json/);
  });

  it('rejects unauthenticated requests, malformed JSON, and cross-origin access', async () => {
    await request(app).get('/api/v1/payroll/periods').expect(401);
    await request(app).post('/api/v1/auth/login').set('Content-Type', 'application/json').send('{').expect(400);
    await request(app).get('/health/live').set('Origin', 'https://untrusted.example').expect(403);
    await request(app).post('/api/v1/auth/register').send({}).expect(401);
  });

  it('returns Android and iPhone installation metadata over the public API', async () => {
    const result = await request(app).get('/api/v1/distribution').expect(200);
    const payload = result.body as { data: { android: { format: string }; iphone: { format: string } } };
    expect(payload.data.android.format).toBe('signed APK');
    expect(payload.data.iphone.format).toBe('PWA');
  });
});
