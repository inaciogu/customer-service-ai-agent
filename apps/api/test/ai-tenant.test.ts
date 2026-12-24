const create = jest.fn().mockResolvedValue({ choices: [{ message: { content: 'Olá' } }] });
jest.mock('openai', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({ chat: { completions: { create } } })),
}));
jest.mock('../src/config/env', () => ({
  __esModule: true,
  default: {
    openai: { apiKey: 'test', model: 'test' },
    pinecone: { apiKey: '', index: '' },
  },
}));
jest.mock('../src/storage', () => ({
  getEstablishment: jest.fn((id: string) => ({
    id,
    name: 'Nome ' + id,
    instructions: 'Instrução ' + id,
  })),
  listDocuments: jest.fn((id: string) => [
    { id: 'doc', title: 'Corte', content: 'Corte exclusivo ' + id },
  ]),
}));
jest.mock('../src/services/calendar.service', () => ({ getCalendar: jest.fn() }));
jest.mock('../src/utils/logger', () => ({
  __esModule: true,
  default: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

import { getAI } from '../src/services/ai.service';
import { getConversations } from '../src/services/conversation.service';

test('OpenAI receives only the current establishment instructions and documents', async () => {
  await getAI('empresa-a').processMessage(
    getConversations('empresa-a').addUserMessage('mesmo-numero', 'Corte'),
  );
  await getAI('empresa-b').processMessage(
    getConversations('empresa-b').addUserMessage('mesmo-numero', 'Corte'),
  );
  const first = create.mock.calls[0][0].messages[0].content as string;
  const second = create.mock.calls[1][0].messages[0].content as string;
  expect(first).toContain('Instrução empresa-a');
  expect(first).toContain('Corte exclusivo empresa-a');
  expect(first).not.toContain('empresa-b');
  expect(second).toContain('Instrução empresa-b');
  expect(second).toContain('Corte exclusivo empresa-b');
  expect(second).not.toContain('empresa-a');
});
