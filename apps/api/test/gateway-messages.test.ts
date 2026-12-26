import crypto from 'node:crypto';
import express from 'express';
import request from 'supertest';

jest.mock('../src/config/env', () => ({
  __esModule: true,
  default: {
    environment: 'test',
    gateway: {
      url: 'https://gateway.invalid',
      apiKey: 'private',
      webhookSecret: 'test-signing-secret',
    },
    openai: { apiKey: 'test' },
  },
}));
jest.mock('../src/utils/logger', () => ({
  __esModule: true,
  default: { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));
const assertActiveConnection = jest.fn();
const sendReply = jest.fn();
jest.mock('../src/services/gateway.service', () => ({
  GatewayError: class GatewayError extends Error {
    constructor(
      public status: number,
      public code: string,
    ) {
      super(code);
    }
  },
  getGateway: jest.fn(() => ({ assertActiveConnection, sendReply })),
}));
const processMessage = jest.fn();
jest.mock('../src/services/ai.service', () => ({ getAI: jest.fn(() => ({ processMessage })) }));
const addUserMessage = jest.fn((_id: string, text: string) => ({
  messages: [{ role: 'user', content: text }],
}));
const addAssistantMessage = jest.fn();
jest.mock('../src/services/conversation.service', () => ({
  getConversations: jest.fn(() => ({
    addUserMessage,
    addAssistantMessage,
    restoreHistory: jest.fn(),
  })),
}));

import router from '../src/routes/gateway-events';
import { processOneGatewayEvent } from '../src/services/gateway-messages';
import {
  createEstablishment,
  writeIntegration,
  recoverGatewayEvents,
  enqueueGatewayEvent,
  markGatewayEventProcessing,
  nextGatewayEvent,
  GatewayEvent,
} from '../src/storage';

const app = express();
app.use(
  express.json({
    verify(req, _res, body) {
      (req as express.Request & { rawBody: Buffer }).rawBody = body;
    },
  }),
);
app.use('/gateway', router);
let tenantA: string;
let tenantB: string;
beforeAll(async () => {
  tenantA = (await createEstablishment('A', 'a@example.org', 'fake'))!;
  tenantB = (await createEstablishment('B', 'b@example.org', 'fake'))!;
  await writeIntegration(tenantA, 'whatsapp', { connectionId: 'conn_A' });
  await writeIntegration(tenantB, 'whatsapp', { connectionId: 'conn_B' });
});
const event = (id: string, tenant = tenantA, connection = 'conn_A'): GatewayEvent => ({
  id,
  type: 'message.received',
  occurred_at: new Date().toISOString(),
  external_customer_id: tenant,
  connection_id: connection,
  data: { message_id: 'wamid.' + id, from: '5511999999999', kind: 'text', text: 'Oi' },
});
function signed(
  value: GatewayEvent,
  timestamp = String(Math.floor(Date.now() / 1000)),
  secret = 'test-signing-secret',
) {
  const body = JSON.stringify(value);
  const signature = crypto
    .createHmac('sha256', secret)
    .update(timestamp + '.')
    .update(body)
    .digest('hex');
  return request(app)
    .post('/gateway')
    .set('Content-Type', 'application/json')
    .set('X-Gateway-Timestamp', timestamp)
    .set('X-Gateway-Signature', 'sha256=' + signature)
    .send(body);
}

beforeEach(() => {
  jest.clearAllMocks();
  assertActiveConnection.mockResolvedValue(true);
  sendReply.mockResolvedValue(undefined);
  processMessage.mockResolvedValue({ content: 'Olá' });
});

test('verifies signature, expiry and connection ownership before accepting', async () => {
  const input = event('evt_first');
  await signed(input, String(Math.floor(Date.now() / 1000)), 'wrong').expect(401);
  await signed(input, String(Math.floor(Date.now() / 1000) - 301)).expect(401);
  await signed({ ...input, external_customer_id: tenantB }).expect(403);
  await signed(input).expect(202);
  await signed(input).expect(202);
  await signed({ ...input, data: { ...input.data, text: 'tampered' } }).expect(409);
  await processOneGatewayEvent();
  expect(sendReply).toHaveBeenCalledTimes(1);
});

test('same customer talking to two businesses gets isolated AI and correct connection replies', async () => {
  const a = event('evt_separate_a'),
    b = event('evt_separate_b', tenantB, 'conn_B');
  await signed(a).expect(202);
  await signed(b).expect(202);
  await processOneGatewayEvent();
  await processOneGatewayEvent();
  const { getAI } = jest.requireMock('../src/services/ai.service');
  const { getConversations } = jest.requireMock('../src/services/conversation.service');
  expect(getAI).toHaveBeenCalledWith(tenantA);
  expect(getAI).toHaveBeenCalledWith(tenantB);
  expect(getConversations).toHaveBeenCalledWith(tenantA);
  expect(getConversations).toHaveBeenCalledWith(tenantB);
  expect(sendReply).toHaveBeenCalledWith(
    a.id,
    a.connection_id,
    a.data.message_id,
    a.data.from,
    'Olá',
  );
  expect(sendReply).toHaveBeenCalledWith(
    b.id,
    b.connection_id,
    b.data.message_id,
    b.data.from,
    'Olá',
  );
  expect(addUserMessage.mock.calls.map((call) => call[0])).toEqual([
    'conn_A:5511999999999',
    'conn_B:5511999999999',
  ]);
});

test('network retry reuses stored answer and idempotency key without rerunning AI', async () => {
  const e = event('evt_retry');
  await signed(e).expect(202);
  sendReply.mockRejectedValueOnce(new Error('timeout'));
  await processOneGatewayEvent();
  expect(processMessage).toHaveBeenCalledTimes(1);
  jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 100000);
  await processOneGatewayEvent();
  expect(processMessage).toHaveBeenCalledTimes(1);
  expect(sendReply).toHaveBeenCalledTimes(2);
  expect(sendReply.mock.calls[0]).toEqual(sendReply.mock.calls[1]);
  jest.restoreAllMocks();
});

test('interrupted model call is held and blocks later messages only for that sender', async () => {
  const a = event('evt_uncertain');
  const b = event('evt_later');
  const c = event('evt_other_sender', tenantB, 'conn_B');
  await enqueueGatewayEvent(a, JSON.stringify(a));
  await enqueueGatewayEvent(b, JSON.stringify(b));
  await enqueueGatewayEvent(c, JSON.stringify(c));
  expect(await markGatewayEventProcessing(a.id)).toBe(true);
  await recoverGatewayEvents();
  expect((await nextGatewayEvent())?.id).toBe(c.id);
});
