import { createHmac } from 'node:crypto';
import { Request, Response } from 'express';

jest.mock('../src/storage', () => ({
  getEstablishment: jest.fn((id: string) =>
    id === 'tenant-a' ? { id, name: 'A', instructions: '' } : undefined,
  ),
  listDocuments: jest.fn((id: string) =>
    id === 'tenant-a'
      ? [{ id: 'one', title: 'Corte', content: 'Valor do corte quinze reais' }]
      : [{ id: 'two', title: 'Corte', content: 'Valor do corte trinta reais' }],
  ),
}));
jest.mock('../src/utils/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), debug: jest.fn(), error: jest.fn(), warn: jest.fn() },
}));
jest.mock('../src/config/env', () => ({
  __esModule: true,
  default: {
    openai: { apiKey: '' },
    pinecone: { apiKey: '', index: '' },
    legacyTenantId: 'tenant-a',
    whatsapp: { appSecret: 'test-secret', verifyToken: 'verify', phoneNumberId: '10' },
  },
}));
jest.mock('../src/services/message-processor.service', () => ({
  __esModule: true,
  default: { processMessages: jest.fn() },
}));

import { getConversations } from '../src/services/conversation.service';
import { getKnowledge } from '../src/services/knowledge.service';
import controller from '../src/controllers/webhook.controller';
import processor from '../src/services/message-processor.service';

test('conversation histories are isolated even for the same phone number', () => {
  const a = getConversations('tenant-a');
  const b = getConversations('tenant-b');
  a.addUserMessage('same-phone', 'Cliente da empresa A');
  expect(b.getOrCreateConversation('same-phone').messages).toEqual([]);
  expect(a.getOrCreateConversation('same-phone').messages[0].content).toBe('Cliente da empresa A');
});

test('knowledge retrieval only reads the requesting establishment documents', async () => {
  const a = await getKnowledge('tenant-a').query('valor corte');
  const b = await getKnowledge('tenant-b').query('valor corte');
  expect(a).toHaveLength(1);
  expect(b).toHaveLength(1);
  expect(a[0].document.content).toContain('quinze');
  expect(b[0].document.content).toContain('trinta');
});

test('legacy webhook rejects forged signatures and ignores another number', async () => {
  const value = { metadata: { phone_number_id: '999' }, messages: [{ id: 'm1' }] };
  const body = {
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ field: 'messages', value }] }],
  };
  const rawBody = Buffer.from(JSON.stringify(body));
  const signature = 'sha256=' + createHmac('sha256', 'test-secret').update(rawBody).digest('hex');
  const response = () => {
    const res = { status: jest.fn(), send: jest.fn(), sendStatus: jest.fn() };
    res.status.mockReturnValue(res);
    return res;
  };
  const makeRequest = (header: string) =>
    ({ body, rawBody, get: () => header }) as unknown as Request;
  const invalid = response();
  await controller.handleWebhook(
    makeRequest('sha256=' + '0'.repeat(64)),
    invalid as unknown as Response,
  );
  expect(invalid.sendStatus).toHaveBeenCalledWith(401);
  const wrongNumber = response();
  await controller.handleWebhook(makeRequest(signature), wrongNumber as unknown as Response);
  expect(wrongNumber.status).toHaveBeenCalledWith(200);
  expect(processor.processMessages).not.toHaveBeenCalled();
  value.metadata.phone_number_id = '10';
  const matchingRaw = Buffer.from(JSON.stringify(body));
  const matchingSignature =
    'sha256=' + createHmac('sha256', 'test-secret').update(matchingRaw).digest('hex');
  await controller.handleWebhook(
    { body, rawBody: matchingRaw, get: () => matchingSignature } as unknown as Request,
    response() as unknown as Response,
  );
  expect(processor.processMessages).toHaveBeenCalledWith('tenant-a', value);
});
