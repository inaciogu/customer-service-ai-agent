const create = jest.fn();
jest.mock('openai', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({ chat: { completions: { create } } })),
}));
jest.mock('../src/config/env', () => ({
  __esModule: true,
  default: { openai: { apiKey: 'test', model: 'test' }, pinecone: { apiKey: '', index: '' } },
}));
jest.mock('../src/storage', () => ({
  getEstablishment: jest.fn((id: string) => ({ id, name: 'A', instructions: '' })),
  listDocuments: jest.fn(() => []),
}));
jest.mock('../src/services/calendar.service', () => ({ getCalendar: jest.fn() }));
jest.mock('../src/utils/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { getAI, recentHistory } from '../src/services/ai.service';
import { getConversations } from '../src/services/conversation.service';
import type { Message } from '../src/interfaces/ai';

const toolCall = {
  id: 'call',
  type: 'function' as const,
  function: { name: 'search_knowledge_base', arguments: '{"query":"corte"}' },
};

test('tool rounds stop at the bound and the last call cannot use tools', async () => {
  create.mockResolvedValue({
    choices: [{ message: { content: 'ok', tool_calls: [toolCall] } }],
  });
  const context = getConversations('bounded').addUserMessage('visitor', 'Corte');
  const response = await getAI('bounded').processMessage(context);
  expect(response.content).toBe('ok');
  expect(create).toHaveBeenCalledTimes(6);
  expect(create.mock.calls.map((call) => call[0].tool_choice)).toEqual([
    ...Array(5).fill(undefined),
    'none',
  ]);
  expect(context.messages.filter((message) => message.role === 'tool')).toHaveLength(5);
});

test('history trimming starts at a user message and keeps tool pairs together', () => {
  const messages: Message[] = [];
  for (let n = 0; n < 30; n++) {
    messages.push(
      { role: 'user', content: 'u' + n },
      { role: 'assistant', content: '', tool_calls: [toolCall] },
      { role: 'tool', tool_call_id: 'call', content: '{}' },
      { role: 'assistant', content: 'a' + n },
    );
  }
  for (const limit of [37, 38, 39, 40]) {
    const recent = recentHistory(messages, limit);
    expect(recent.length).toBeLessThanOrEqual(limit);
    expect(recent[0].role).toBe('user');
    expect(recent[recent.length - 1]).toBe(messages[messages.length - 1]);
  }
  expect(recentHistory(messages.slice(0, 8))).toHaveLength(8);
  // One turn longer than the window is sent whole rather than cut apart.
  expect(recentHistory(messages.slice(0, 4), 2)).toHaveLength(4);
});
