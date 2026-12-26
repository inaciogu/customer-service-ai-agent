const insert = jest.fn();
const query = jest.fn();
jest.mock('googleapis', () => ({
  google: {
    auth: {
      OAuth2: jest.fn(() => ({
        credentials: { access_token: 'token' },
        setCredentials: jest.fn(),
      })),
    },
    calendar: jest.fn(() => ({ events: { insert }, freebusy: { query } })),
  },
}));
jest.mock('../src/config/env', () => ({
  __esModule: true,
  default: { googleCalendar: { clientId: '', clientSecret: '', redirectUrl: '' } },
}));
jest.mock('../src/storage', () => ({
  readIntegration: jest.fn().mockResolvedValue(undefined),
  writeIntegration: jest.fn(),
}));
jest.mock('../src/utils/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { getCalendar } from '../src/services/calendar.service';

const request = {
  customerName: 'Ana',
  customerPhone: '5511999999999',
  customerEmail: 'ana@example.org',
  eventType: 'consulta',
  preferredDate: '2026-03-10',
  preferredTimeSlot: '10:00-11:00',
};

const free = { data: { calendars: { primary: { busy: [] } } } };
const taken = {
  data: {
    calendars: { primary: { busy: [{ start: '2026-03-10T13:30:00Z', end: '2026-03-10T14:00:00Z' }] } },
  },
};

beforeEach(() => {
  insert.mockReset().mockResolvedValue({ data: { id: 'event' } });
  query.mockReset().mockResolvedValue(free);
});

test('WhatsApp bookings still invite the customer, in the business zone', async () => {
  await (await getCalendar('tenant')).scheduleAppointment(request);
  const [{ requestBody, sendUpdates }] = insert.mock.calls[0];
  expect(sendUpdates).toBe('all');
  expect(requestBody.attendees).toEqual([{ email: 'ana@example.org', name: 'Ana' }]);
  expect(requestBody.start).toEqual({
    dateTime: '2026-03-10T13:00:00.000Z',
    timeZone: 'America/Sao_Paulo',
  });
  expect(requestBody.description).toBe('Phone: 5511999999999');
});

test('web bookings send no invitations and keep the email in the description', async () => {
  await (await getCalendar('tenant')).scheduleAppointment({ ...request, channel: 'web' });
  const [{ requestBody, sendUpdates }] = insert.mock.calls[0];
  expect(sendUpdates).toBe('none');
  expect(requestBody).not.toHaveProperty('attendees');
  expect(requestBody.description).toBe('Phone: 5511999999999\nEmail: ana@example.org');
});

test.each([
  ['10:30', 90, '15:00'],
  ['10:30', 45, '14:15'],
  ['10:30', undefined, '14:30'],
  ['10:30-12:00', 30, '15:00'],
])('a %s slot lasting %s minutes ends at %sZ', async (preferredTimeSlot, duration, end) => {
  await (
    await getCalendar('tenant')
  ).scheduleAppointment({ ...request, preferredTimeSlot, duration });
  const { requestBody } = insert.mock.calls[0][0];
  expect(requestBody.start.dateTime).toBe('2026-03-10T13:30:00.000Z');
  expect(requestBody.end.dateTime).toBe(`2026-03-10T${end}:00.000Z`);
});

test.each([
  { preferredDate: undefined },
  { preferredTimeSlot: undefined },
  { preferredTimeSlot: 'manhã' },
  { preferredTimeSlot: '11:00-10:00' },
  { preferredDate: 'terça' },
])('never invents a time: %j', async (change) => {
  await expect(
    (await getCalendar('tenant')).scheduleAppointment({ ...request, ...change }),
  ).rejects.toMatchObject({ code: 'time_required' });
  expect(query).not.toHaveBeenCalled();
  expect(insert).not.toHaveBeenCalled();
});

test('a taken time is refused after checking exactly the requested period', async () => {
  query.mockResolvedValue(taken);
  await expect((await getCalendar('tenant')).scheduleAppointment(request)).rejects.toMatchObject({
    code: 'slot_unavailable',
  });
  expect(query.mock.calls[0][0].requestBody).toMatchObject({
    timeMin: '2026-03-10T13:00:00.000Z',
    timeMax: '2026-03-10T14:00:00.000Z',
  });
  expect(insert).not.toHaveBeenCalled();
});

test('an unreadable calendar is not treated as free', async () => {
  query.mockResolvedValue({
    data: { calendars: { primary: { errors: [{ reason: 'internalError' }], busy: [] } } },
  });
  await expect((await getCalendar('tenant')).scheduleAppointment(request)).rejects.toThrow(
    'Calendar availability is unknown',
  );
  expect(insert).not.toHaveBeenCalled();
});

test('two simultaneous requests for one time create a single event', async () => {
  query.mockImplementation(async () => (insert.mock.calls.length ? taken : free));
  const calendar = await getCalendar('tenant');
  const results = await Promise.allSettled([
    calendar.scheduleAppointment(request),
    calendar.scheduleAppointment({ ...request, customerName: 'Bia', channel: 'web' }),
  ]);
  expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected']);
  expect(insert).toHaveBeenCalledTimes(1);
  // A refused booking does not block the next one.
  query.mockResolvedValue(free);
  await calendar.scheduleAppointment({ ...request, preferredTimeSlot: '15:00' });
  expect(insert).toHaveBeenCalledTimes(2);
});

test('a WhatsApp booking without an email invites nobody', async () => {
  await (
    await getCalendar('tenant')
  ).scheduleAppointment({ ...request, customerEmail: undefined });
  expect(insert.mock.calls[0][0].requestBody).not.toHaveProperty('attendees');
});
