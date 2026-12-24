import axios from 'axios';

jest.mock('../src/config/env', () => ({
  __esModule: true,
  default: {
    gateway: {
      url: 'https://gateway.test',
      apiKey: 'private-api-key',
      customerId: 'whatsapp-test-customer',
    },
  },
}));
jest.mock('axios');
jest.mock('../src/storage', () => {
  const state = new Map<string, string>();
  return {
    readIntegration: (id: string, provider: string) =>
      JSON.parse(state.get(`${id}:${provider}`) || 'null'),
    writeIntegration: (id: string, provider: string, data: unknown) =>
      state.set(`${id}:${provider}`, JSON.stringify(data)),
    clearTestState: () => state.clear(),
  };
});

import { GatewayService, GatewayError } from '../src/services/gateway.service';

const request = axios.request as jest.MockedFunction<typeof axios.request>;
const gateway = new GatewayService('whatsapp-test-customer');
const otherGateway = new GatewayService('other-customer');
const clearTestState = jest.requireMock('../src/storage').clearTestState;
const pending = {
  id: 'cs_1',
  status: 'pending',
  external_customer_id: 'whatsapp-test-customer',
  expires_at: '2099-01-01T00:00:00Z',
  embedded_signup: { app_id: '123', config_id: '456' },
};
const completed = { ...pending, status: 'completed', connection_id: 'conn_1' };
const input = { id: 'cs_1', code: 'secret-code', phone_number_id: '123', waba_ids: ['456'] };
const active = { id: 'conn_1', status: 'active', display_phone_number: '+55 11 99999-0000' };

beforeEach(() => {
  clearTestState();
  request.mockReset();
});

test('binds completion to its browser session and does not leak the gateway key', async () => {
  request.mockResolvedValueOnce({ data: pending });
  await expect(gateway.start('session-a')).resolves.toEqual({
    id: pending.id,
    expires_at: pending.expires_at,
    embedded_signup: pending.embedded_signup,
  });
  expect(request.mock.calls[0][0]).toMatchObject({
    method: 'POST',
    url: 'https://gateway.test/v1/connection-sessions',
    headers: { Authorization: 'Bearer private-api-key' },
    data: { external_customer_id: 'whatsapp-test-customer' },
  });
  await expect(gateway.complete('session-b', input)).rejects.toMatchObject({
    status: 403,
    code: 'signup_session_invalid',
  });
  expect(request).toHaveBeenCalledTimes(1);
});

test('an establishment cannot complete or read another establishment signup', async () => {
  request.mockResolvedValueOnce({ data: pending });
  await gateway.start('same-session');
  await expect(otherGateway.complete('same-session', input)).rejects.toMatchObject({ status: 403 });
  await expect(otherGateway.getStatus()).resolves.toEqual({ status: 'disconnected' });
  expect(request).toHaveBeenCalledTimes(1);
  request.mockResolvedValueOnce({
    data: { ...pending, id: 'other-session', external_customer_id: 'other-customer' },
  });
  await otherGateway.start('same-session');
  expect(request.mock.calls[1][0]?.data).toEqual({ external_customer_id: 'other-customer' });
});

test('completes, persists the connection, reads live status and reconnects using the original ID', async () => {
  request.mockResolvedValueOnce({ data: pending });
  await gateway.start('session-a');
  request
    .mockResolvedValueOnce({ data: pending })
    .mockResolvedValueOnce({ data: completed })
    .mockResolvedValueOnce({ data: active });
  await expect(gateway.complete('session-a', input)).resolves.toEqual({
    status: 'connected',
    label: active.display_phone_number,
  });
  request.mockResolvedValueOnce({ data: { ...active, status: 'disconnected' } });
  await expect(gateway.getStatus()).resolves.toEqual({
    status: 'revoked',
    label: active.display_phone_number,
  });
  request.mockResolvedValueOnce({ data: { ...pending, id: 'cs_2' } });
  await gateway.start('session-a');
  expect(request.mock.calls[5][0]?.data).toEqual({
    external_customer_id: 'whatsapp-test-customer',
    connection_id: 'conn_1',
  });
});

test('recovers a lost completion response by reading the gateway session', async () => {
  request.mockResolvedValueOnce({ data: pending });
  await gateway.start('session-a');
  request.mockResolvedValueOnce({ data: completed }).mockResolvedValueOnce({ data: active });
  await expect(gateway.complete('session-a', input)).resolves.toEqual({
    status: 'connected',
    label: active.display_phone_number,
  });
  expect(request.mock.calls.map((call) => call[0]?.method)).toEqual(['POST', 'GET', 'GET']);
  request.mockResolvedValueOnce({ data: active });
  await expect(gateway.getStatus()).resolves.toMatchObject({ status: 'connected' });
});

test('rejects a gateway session returned for a different customer', async () => {
  request.mockResolvedValueOnce({ data: { ...pending, external_customer_id: 'another-customer' } });
  await expect(gateway.start('session-a')).rejects.toEqual(
    new GatewayError(502, 'gateway_invalid_response'),
  );
});

test('an expired reconnect cannot report the old connection as a successful completion', async () => {
  request.mockResolvedValueOnce({ data: pending });
  await gateway.start('session-a');
  request.mockResolvedValueOnce({ data: completed }).mockResolvedValueOnce({ data: active });
  await gateway.complete('session-a', input);
  const second = { ...pending, id: 'cs_2' };
  request.mockResolvedValueOnce({ data: second });
  await gateway.start('session-a');
  request.mockResolvedValueOnce({ data: { ...second, status: 'expired' } });
  await expect(gateway.complete('session-a', { ...input, id: 'cs_2' })).rejects.toMatchObject({
    status: 409,
    code: 'signup_restart_required',
  });
});

test('a gateway authentication failure is not reported as a browser session failure', async () => {
  (axios.isAxiosError as unknown as jest.Mock).mockReturnValueOnce(true);
  request.mockRejectedValueOnce({
    response: { status: 401, data: { error: { code: 'unauthorized' } } },
  });
  await expect(gateway.start('session-a')).rejects.toMatchObject({ status: 502 });
});

test('active connection validation matches the owner and authorization time', async () => {
  request.mockResolvedValueOnce({ data: pending });
  await gateway.start('session-a');
  request.mockResolvedValueOnce({ data: completed }).mockResolvedValueOnce({ data: active });
  await gateway.complete('session-a', input);
  const author = '2026-01-01T00:00:00Z';
  request.mockResolvedValueOnce({
    data: { ...active, external_customer_id: 'whatsapp-test-customer', authorized_at: author },
  });
  expect(await gateway.assertActiveConnection('conn_1', '2026-01-01T00:00:01Z')).toBe(true);
  request.mockResolvedValueOnce({
    data: { ...active, external_customer_id: 'other', authorized_at: author },
  });
  expect(await gateway.assertActiveConnection('conn_1', '2026-01-01T00:00:01Z')).toBe(false);
  request.mockResolvedValueOnce({
    data: { ...active, external_customer_id: 'whatsapp-test-customer', authorized_at: author },
  });
  expect(await gateway.assertActiveConnection('conn_1', '2025-12-31T23:59:59Z')).toBe(false);
  expect(await gateway.assertActiveConnection('conn_other', '2026-01-01T00:00:01Z')).toBe(false);
});
