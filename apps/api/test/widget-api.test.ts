import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';

jest.mock('../src/config/env', () => ({
  __esModule: true,
  default: {
    environment: 'test',
    openai: { apiKey: 'test' },
    gateway: { url: '', apiKey: '' },
    googleCalendar: { clientId: '', clientSecret: '', redirectUrl: '' },
    widgetDailyLimit: 6,
  },
}));
jest.mock('../src/utils/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.mock('../src/services/web-messages', () => ({ wakeWebWorker: jest.fn() }));

import config from '../src/config/env';
import integrations from '../src/routes/integrations';
import { widgetApi, widgetPages } from '../src/routes/widget';
import { normalizeDomain } from '../src/routes/widget-settings';
import { completeWebMessage, failWebMessage, markGatewayEventProcessing } from '../src/storage';

const dist = mkdtempSync(path.join(tmpdir(), 'widget-dist-'));
writeFileSync(path.join(dist, 'widget.html'), '<!doctype html><title>widget</title>');
afterAll(() => rmSync(dist, { recursive: true, force: true }));

function server() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.use('/api/widget', widgetApi());
  app.use('/api', integrations);
  app.use(widgetPages(dist));
  app.use(express.static(dist));
  return app;
}
const app = server();

async function owner(name: string) {
  const response = await request(app)
    .post('/api/register')
    .send({ name, email: name + '@widget.example.org', password: 'private-test-only-password' })
    .expect(200);
  return {
    Cookie: response.headers['set-cookie'][0].split(';')[0],
    'X-Establishment-Id': response.body.establishment.id as string,
  };
}
const settings = {
  enabled: true,
  domains: ['https://Loja.example.com/', 'http://localhost:8080'],
  title: 'Atendimento',
  greeting: 'Olá!',
  color: '#1F553D',
};
async function widget(name: string) {
  const headers = await owner(name);
  const response = await request(app)
    .put('/api/integrations/widget')
    .set(headers)
    .send(settings)
    .expect(200);
  return { headers, key: response.body.key as string };
}
let ip = 0;
const newVisitor = () => ({
  'X-Widget-Visitor': randomUUID().replace(/-/g, '').repeat(2),
  'X-Forwarded-For': '10.0.' + Math.floor(++ip / 250) + '.' + (ip % 250),
});
const post = (
  key: string,
  visitor: Record<string, string>,
  body: object = { id: randomUUID(), text: 'Oi' },
  target = app,
) => request(target).post(`/api/widget/${key}/messages`).set(visitor).send(body);

test('settings require a session and are isolated between owners', async () => {
  await request(app).get('/api/integrations/widget').expect(401);
  await request(app).put('/api/integrations/widget').send(settings).expect(401);
  const a = await widget('alpha');
  const bHeaders = await owner('beta');
  const fresh = await request(app).get('/api/integrations/widget').set(bHeaders).expect(200);
  expect(fresh.body).toMatchObject({ status: 'disconnected', enabled: false, domains: [] });
  expect(fresh.body.key).toBeUndefined();
  await request(app)
    .put('/api/integrations/widget')
    .set({ ...bHeaders, 'X-Establishment-Id': a.headers['X-Establishment-Id'] })
    .send(settings)
    .expect(403);
  const saved = await request(app).get('/api/integrations/widget').set(a.headers).expect(200);
  expect(saved.body).toMatchObject({
    status: 'connected',
    key: a.key,
    domains: ['https://loja.example.com', 'http://localhost:8080'],
    color: '#1f553d',
  });
  expect(a.key).toMatch(/^web_[a-f0-9]{32}$/);
  const again = await request(app)
    .put('/api/integrations/widget')
    .set(a.headers)
    .send({ ...settings, title: 'Novo' })
    .expect(200);
  expect(again.body.key).toBe(a.key);
});

test('settings validation rejects bad values and CSP injection', async () => {
  const headers = await owner('gamma');
  const put = (change: object) =>
    request(app)
      .put('/api/integrations/widget')
      .set(headers)
      .send({ ...settings, ...change });
  for (const domain of [
    'http://example.com',
    'example.com',
    'https://*.example.com',
    'https://*',
    "https://a.com; script-src 'unsafe-inline'",
    'https://a.com https://b.com',
    'https://a.com,https://b.com',
    'https://user:pass@example.com',
    'https://example.com/path',
    'https://example.com/a/..',
    'https://example.com?x=1',
    'https://example.com#x',
    'https://example.com\r\nX-Test: 1',
    'https://%2a',
    'https://[::1]',
    "'self'",
    'data:text/html,x',
    'ftp://example.com',
  ]) {
    expect([domain, normalizeDomain(domain)]).toEqual([domain, undefined]);
    await put({ domains: [domain] }).expect(400);
  }
  expect(normalizeDomain('http://127.0.0.1:3000')).toBe('http://127.0.0.1:3000');
  expect(normalizeDomain('https://clínica.com.br:443')).toBe('https://xn--clnica-4va.com.br');
  for (const change of [
    { title: ' ' },
    { title: 'x'.repeat(61) },
    { greeting: 'x'.repeat(301) },
    { color: 'red' },
    { domains: [] },
    { domains: Array.from({ length: 11 }, (_, n) => `https://s${n}.com`) },
  ])
    await put(change).expect(400);
  await put({ enabled: false, domains: [] }).expect(200);
});

test('the page carries the framing policy and hides unknown or disabled widgets', async () => {
  const a = await widget('delta');
  const page = await request(app).get('/widget/' + a.key).expect(200);
  expect(page.headers['content-security-policy']).toBe(
    'frame-ancestors https://loja.example.com http://localhost:8080',
  );
  expect(page.headers['referrer-policy']).toBe('no-referrer');
  expect(page.headers['cache-control']).toBe('no-store');
  for (const direct of ['/widget.html', '/Widget.HTML', '/widget%2Ehtml', '//widget.html'])
    await request(app).get(direct).expect(404);
  await request(app)
    .get('/widget/web_' + '0'.repeat(32))
    .expect(404);
  const config = await request(app).get(`/api/widget/${a.key}/config`).expect(200);
  expect(config.body).toEqual({ title: 'Atendimento', greeting: 'Olá!', color: '#1f553d' });
  await request(app)
    .put('/api/integrations/widget')
    .set(a.headers)
    .send({ ...settings, enabled: false })
    .expect(200);
  await request(app).get('/widget/' + a.key).expect(404);
  await request(app).get(`/api/widget/${a.key}/config`).expect(404);
  await request(app).get(`/api/widget/${a.key}/messages`).set(newVisitor()).expect(404);
  await post(a.key, newVisitor()).expect(404);
});

test('messages are idempotent, private to each visitor and never expose internals', async () => {
  const a = await widget('epsilon');
  const other = await widget('zeta');
  const visitor = newVisitor();
  const id = randomUUID();
  await post(a.key, visitor, { id, text: '  Oi  ' }).expect(202);
  await post(a.key, visitor, { id, text: 'Oi' }).expect(202);
  expect((await post(a.key, visitor, { id, text: 'outro' }).expect(409)).text).toBe('Conflict');
  await post(a.key, newVisitor(), { id, text: 'Oi' }).expect(409);
  await post(other.key, visitor, { id, text: 'Oi' }).expect(409);
  await request(app)
    .post(`/api/widget/${a.key}/messages`)
    .set(visitor)
    .type('form')
    .send({ id, text: 'Oi' })
    .expect(415);
  await post(a.key, visitor, { id: 'x', text: 'Oi' }).expect(400);
  await post(a.key, visitor, { id: randomUUID(), text: '   ' }).expect(400);
  await post(a.key, visitor, { id: randomUUID(), text: 'x'.repeat(2001) }).expect(400);
  await post(a.key, {}, { id: randomUUID(), text: 'Oi' }).expect(400);
  const list = () => request(app).get(`/api/widget/${a.key}/messages`).set(visitor).expect(200);
  expect((await list()).body).toEqual({
    messages: [{ id, text: 'Oi', reply: null, status: 'pending' }],
  });
  await request(app)
    .get(`/api/widget/${a.key}/messages`)
    .set(newVisitor())
    .expect(200, { messages: [] });
  await markGatewayEventProcessing(id);
  await completeWebMessage(id, 'Olá');
  const second = randomUUID();
  await post(a.key, visitor, { id: second, text: 'Mais' }).expect(202);
  await failWebMessage(second);
  expect((await list()).body.messages).toEqual([
    { id, text: 'Oi', reply: 'Olá', status: 'answered' },
    { id: second, text: 'Mais', reply: null, status: 'failed' },
  ]);
});

const limited = (response: request.Response) =>
  expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);

test('limits unanswered messages and the daily total, not idempotent retries', async () => {
  const a = await widget('eta');
  const visitor = newVisitor();
  const first = { id: randomUUID(), text: 'Oi' };
  await post(a.key, visitor, first).expect(202);
  for (let n = 0; n < 2; n++) await post(a.key, visitor).expect(202);
  limited(await post(a.key, visitor).expect(429));
  for (let n = 0; n < 3; n++) await post(a.key, newVisitor()).expect(202);
  limited(await post(a.key, newVisitor()).expect(429));
  await post(a.key, visitor, first).expect(202);
});

test('limits messages per visitor and per address, and reads per address', async () => {
  const a = await widget('theta');
  const limit = config.widgetDailyLimit;
  config.widgetDailyLimit = 1000;
  try {
    let target = server();
    const visitor = newVisitor();
    const body = { id: randomUUID(), text: 'Oi' };
    // Idempotent retries count against the per-minute windows but create nothing.
    for (let n = 0; n < 10; n++)
      await post(
        a.key,
        { ...visitor, 'X-Forwarded-For': '10.9.0.' + n },
        body,
        target,
      ).expect(202);
    limited(
      await post(a.key, { ...visitor, 'X-Forwarded-For': '10.9.1.1' }, body, target).expect(429),
    );
    target = server();
    const address = { 'X-Forwarded-For': '10.8.0.1' };
    for (let n = 0; n < 30; n++)
      await post(a.key, { ...newVisitor(), ...address }, undefined, target).expect(202);
    limited(await post(a.key, { ...newVisitor(), ...address }, undefined, target).expect(429));
    for (let n = 0; n < 120; n++)
      await request(target).get(`/api/widget/${a.key}/config`).set(address).expect(200);
    limited(await request(target).get(`/api/widget/${a.key}/config`).set(address).expect(429));
  } finally {
    config.widgetDailyLimit = limit;
  }
});

test('the public API is unavailable without OpenAI', async () => {
  const a = await widget('iota');
  config.openai.apiKey = '';
  try {
    await request(app).get(`/api/widget/${a.key}/config`).expect(503);
    await post(a.key, newVisitor()).expect(503);
    const own = await request(app).get('/api/integrations/widget').set(a.headers).expect(200);
    expect(own.body.status).toBe('unconfigured');
  } finally {
    config.openai.apiKey = 'test';
  }
});
