import { Body, Controller, Get, Post } from '@nestjs/common';
import { z } from 'zod';
import { Allow } from '../../src/platform/actor';
import { AppError } from '../../src/platform/problem';
import { zod } from '../../src/platform/validation';
import { startApp, type TestApp } from '../app';

const bodySchema = z.strictObject({ minutes: z.number().int().positive() });

@Controller('api/app/probe')
class ProbeController {
  @Post()
  @Allow('public')
  create(@Body(zod(bodySchema)) body: z.infer<typeof bodySchema>) {
    return body;
  }
  @Get('forgotten')
  forgotten() {
    return 'reachable';
  }
  @Get('members')
  @Allow('user')
  members() {
    return 'reachable';
  }
  @Get('missing')
  @Allow('public')
  missing() {
    throw AppError.notFound('The record');
  }
  @Get('broken')
  @Allow('public')
  broken() {
    throw new Error('connection string postgres://secret');
  }
}

describe('HTTP platform', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startApp({ controllers: [ProbeController] });
  });
  afterAll(() => t.stop());

  it('reports readiness of the database and Redis', async () => {
    const res = await t.http().get('/health/ready').expect(200);
    expect(res.body).toEqual({ status: 'ok', checks: { database: 'up', redis: 'up' } });
  });

  it('refuses a route that nobody declared an audience for', async () => {
    await t.http().get('/api/app/probe/forgotten').expect(500);
  });

  it('asks guests to sign in on a members route', async () => {
    const res = await t.http().get('/api/app/probe/members').expect(401);
    expect(res.body.code).toBe('unauthenticated');
  });

  it('names each invalid field and rejects unknown ones', async () => {
    const res = await t.http().post('/api/app/probe').send({ minutes: 0, admin: true }).expect(422);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.body).toMatchObject({ code: 'validation_failed', status: 422 });
    expect(res.body.errors).toHaveLength(2);
  });

  it('keeps the caller request ID, and ignores one that is not safe to log', async () => {
    const kept = await t.http().get('/api/app/probe/missing').set('x-request-id', 'abc-12345');
    expect(kept.status).toBe(404);
    expect(kept.body.requestId).toBe('abc-12345');
    const replaced = await t.http().get('/api/app/probe/missing').set('x-request-id', 'a b');
    expect(replaced.body.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('does not leak internal error messages', async () => {
    const res = await t.http().get('/api/app/probe/broken').expect(500);
    expect(res.text).not.toContain('secret');
  });

  it('rejects a cross-site post', async () => {
    const send = (origin: string) =>
      t.http().post('/api/app/probe').set('origin', origin).send({ minutes: 1 });
    expect((await send('https://evil.example')).status).toBe(403);
    expect((await send('http://localhost:5180')).status).toBe(201);
  });
});
