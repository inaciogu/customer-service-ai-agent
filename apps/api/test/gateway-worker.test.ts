jest.mock('../src/config/env', () => ({
  __esModule: true,
  default: {
    gateway: { url: 'https://example.test', apiKey: 'key', webhookSecret: 'secret' },
    openai: { apiKey: 'key' },
  },
}));
jest.mock('../src/utils/logger', () => ({
  __esModule: true,
  default: { error: jest.fn(), warn: jest.fn() },
}));
jest.mock('../src/storage', () => ({
  recoverGatewayEvents: jest.fn().mockResolvedValue(undefined),
  nextGatewayEvent: jest.fn().mockResolvedValue(undefined),
  nextGatewayRetry: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../src/services/gateway.service', () => ({ getGateway: jest.fn() }));
jest.mock('../src/services/conversation.service', () => ({ getConversations: jest.fn() }));
jest.mock('../src/services/ai.service', () => ({ getAI: jest.fn() }));

import { startGatewayWorker, wakeGatewayWorker } from '../src/services/gateway-messages';
import { nextGatewayEvent, nextGatewayRetry, recoverGatewayEvents } from '../src/storage';

async function flush() {
  for (let n = 0; n < 8; n++) await Promise.resolve();
}

test('recovers before querying, sleeps when idle and schedules only the next eligible retry', async () => {
  jest.useFakeTimers();
  try {
    let recover!: () => void;
    jest.mocked(recoverGatewayEvents).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          recover = resolve;
        }),
    );
    const starting = startGatewayWorker();
    expect(nextGatewayEvent).not.toHaveBeenCalled();
    recover();
    await starting;
    expect(nextGatewayEvent).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
    jest.mocked(nextGatewayRetry).mockResolvedValueOnce(Date.now() + 5000);
    wakeGatewayWorker();
    await flush();
    expect(jest.getTimerCount()).toBe(1);
    await jest.advanceTimersByTimeAsync(4999);
    expect(nextGatewayEvent).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1);
    expect(nextGatewayEvent).toHaveBeenCalledTimes(3);
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});
