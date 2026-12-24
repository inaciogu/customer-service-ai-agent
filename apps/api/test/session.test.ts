import express from 'express';
import request from 'supertest';
import integrations from '../src/routes/integrations';
import { readIntegration, writeIntegration } from '../src/storage';

jest.mock('../src/config/env', () => ({
  environment: 'test',
  googleCalendar: {
    clientId: 'test',
    clientSecret: 'secret',
    redirectUrl: 'http://localhost/api/auth/google/callback',
  },
  gateway: { url: '', apiKey: '' },
}));
jest.mock('../src/utils/logger', () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn() }));

const app = express();
app.use(express.json());
app.use('/api', integrations);
const password = 'private-test-only-password';
const register = (name: string) =>
  request(app)
    .post('/api/register')
    .send({ name, email: name + '@example.org', password })
    .expect(200);
const cookie = (response: request.Response) => response.headers['set-cookie'][0].split(';')[0];

test('integration and management operations require a session and JSON mutations', async () => {
  await request(app).get('/api/session').expect(200, { authenticated: false });
  await request(app).post('/api/session').send({ apiKey: 'previous-api-key' }).expect(401);
  await request(app).post('/api/register').type('form').send({ password }).expect(415);
  for (const provider of ['google', 'whatsapp']) {
    await request(app)
      .get('/api/integrations/' + provider)
      .expect(401);
    await request(app)
      .post('/api/integrations/' + provider + '/start')
      .send({})
      .expect(401);
  }
  for (const path of [
    'documents',
    'knowledge/documents',
    'test/ai',
    'integrations/whatsapp/complete',
  ]) {
    await request(app)
      .post('/api/' + path)
      .send({})
      .expect(401);
  }
  await request(app)
    .get('/api/auth/google/callback?code=private')
    .expect(302)
    .expect('Location', '/?google=error');
});

test('owner login normalizes email, rejects duplicates and revokes the cookie on logout', async () => {
  await register('Owner');
  await request(app)
    .post('/api/register')
    .send({ name: 'duplicate', email: 'OWNER@example.org', password })
    .expect(409);
  await request(app)
    .post('/api/session')
    .send({ email: 'owner@example.org', password: password + '!' })
    .expect(401);
  const login = await request(app)
    .post('/api/session')
    .send({ email: 'owner@example.org', password })
    .expect(200);
  const header = login.headers['set-cookie'][0];
  expect(header).toMatch(/HttpOnly/);
  expect(header).toMatch(/SameSite=Lax/);
  expect(header).toMatch(/Max-Age=28800/);
  expect(login.body.establishment.name).toBe('Owner');
  await request(app).get('/api/session').set('Cookie', cookie(login)).expect(200, login.body);
  await request(app).delete('/api/session').set('Cookie', cookie(login)).send({}).expect(204);
  await request(app)
    .get('/api/session')
    .set('Cookie', cookie(login))
    .expect(200, { authenticated: false });
});

test('two owners cannot read, overwrite or delete each other’s documents, profile or provider state', async () => {
  const a = await register('Alice'),
    b = await register('Bob');
  const aid = a.body.establishment.id,
    bid = b.body.establishment.id;
  const headers = (owner: request.Response) => ({
    Cookie: cookie(owner),
    'X-Establishment-Id': owner.body.establishment.id,
  });
  await request(app)
    .put('/api/establishment')
    .set(headers(a))
    .send({ name: 'Alice', instructions: 'Only A' })
    .expect(200);
  const doc = await request(app)
    .post('/api/documents')
    .set(headers(a))
    .send({ tenantId: bid, title: 'Private', content: 'Only A' })
    .expect(201);
  await request(app).get('/api/documents').set(headers(b)).expect(200, []);
  await request(app)
    .delete('/api/documents/' + doc.body.id)
    .set(headers(b))
    .send({})
    .expect(404);
  await request(app).get('/api/documents').set(headers(a)).expect(200, [doc.body]);
  await request(app)
    .put('/api/establishment')
    .set(headers(b))
    .set('X-Establishment-Id', aid)
    .send({ name: 'changed', instructions: '' })
    .expect(403);
  await request(app).get('/api/session').set(headers(b)).expect(200, b.body);
  await request(app)
    .post('/api/documents')
    .set('Cookie', cookie(b))
    .send({ title: 'x', content: 'y' })
    .expect(403);
  await writeIntegration(aid, 'whatsapp', { connectionId: 'only-a' });
  expect(await readIntegration(aid, 'whatsapp')).toEqual({ connectionId: 'only-a' });
  expect(await readIntegration(bid, 'whatsapp')).toBeUndefined();
  expect(await readIntegration(aid, 'google')).toBeUndefined();
  const start = await request(app)
    .post('/api/integrations/google/start')
    .set(headers(a))
    .send({})
    .expect(200);
  const params = new URL(start.body.url).searchParams;
  expect(params.get('prompt')).toContain('select_account');
  const callback = '/api/auth/google/callback?error=access_denied&state=' + params.get('state');
  await request(app).get(callback).set(headers(b)).expect('Location', '/?google=error');
  await request(app).get(callback).set(headers(a)).expect('Location', '/?google=cancelled');
});
