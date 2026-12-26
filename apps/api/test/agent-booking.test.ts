const create = jest.fn();
const parse = jest.fn();
jest.mock('openai', () => ({
  __esModule: true,
  default: jest.fn(() => ({ chat: { completions: { create, parse } } })),
}));
jest.mock('../src/config/env', () => ({
  __esModule: true,
  default: { openai: { apiKey: 'test', model: 'test' }, pinecone: { apiKey: '', index: '' } },
}));
jest.mock('../src/storage', () => ({
  getEstablishment: jest.fn((id: string) => ({ id, name: 'A', instructions: '' })),
  listDocuments: jest.fn(() => []),
}));
const scheduleAppointment = jest.fn();
jest.mock('../src/services/calendar.service', () => ({
  getCalendar: jest.fn(async () => ({ scheduleAppointment })),
}));
jest.mock('../src/utils/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { BookingError } from '../src/interfaces/calendar';
import { getAI } from '../src/services/ai.service';
import { getConversations } from '../src/services/conversation.service';

// The model asks to book once, then answers in text.
function modelBooks(args: object) {
  create
    .mockResolvedValueOnce({
      choices: [
        {
          message: {
            content: null,
            tool_calls: [
              {
                id: 'call',
                type: 'function',
                function: { name: 'schedule_appointment', arguments: JSON.stringify(args) },
              },
            ],
          },
        },
      ],
    })
    .mockResolvedValueOnce({ choices: [{ message: { content: 'resposta' } }] });
}
const extracted = (value: object) =>
  parse.mockResolvedValue({ choices: [{ message: { parsed: value } }] });
const booking = { customerName: 'Ana', customerPhone: '1', eventType: 'x' };

beforeEach(() => {
  create.mockReset();
  parse.mockReset();
  scheduleAppointment.mockReset().mockResolvedValue({
    id: 'event',
    start: { dateTime: '2026-03-10T13:30:00Z' },
    end: { dateTime: '2026-03-10T15:00:00Z' },
  });
});

test.each([
  [{}, 90],
  [{ duration: 30 }, 30],
])('a start time taken from the message keeps its duration (%j)', async (args, duration) => {
  modelBooks({ ...booking, ...args });
  extracted({
    preferredDate: '2026-03-10',
    preferredTime: '10:30',
    serviceType: 'clareamento',
  });
  const context = getConversations('a').addUserMessage('duration' + duration, 'Dia 10 às 10:30');
  await getAI('a').processMessage(context);
  expect(scheduleAppointment).toHaveBeenCalledWith(
    expect.objectContaining({
      preferredDate: '2026-03-10',
      preferredTimeSlot: '10:30',
      duration,
    }),
  );
});

test.each([
  ['time_required', /Ask the customer for the date and time/],
  ['slot_unavailable', /already taken.*check_availability/],
] as const)('%s is explained to the model and nothing is confirmed', async (code, instruction) => {
  modelBooks(booking);
  extracted({});
  scheduleAppointment.mockRejectedValue(new BookingError(code));
  const context = getConversations('a').addUserMessage(code, 'Quero vir na terça');
  const response = await getAI('a').processMessage(context);
  expect(response.content).toBe('resposta');
  const sent = create.mock.calls[1][0].messages;
  expect(sent.find((message: { role: string }) => message.role === 'tool').content).toBe(
    JSON.stringify({ success: false, error: code }),
  );
  expect(sent[sent.length - 1].content).toMatch(instruction);
  expect(JSON.stringify(sent)).not.toContain('successfully scheduled');
});
