import { randomUUID } from 'node:crypto';

// No gateway configuration: the web lane must work on its own.
jest.mock('../src/config/env', () => ({
  __esModule: true,
  default: {
    environment: 'test',
    openai: { apiKey: 'test' },
    gateway: { url: '', apiKey: '', webhookSecret: '' },
  },
}));
jest.mock('../src/utils/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
const processMessage = jest.fn();
jest.mock('../src/services/ai.service', () => ({ getAI: () => ({ processMessage }) }));

import {
  createEstablishment,
  enqueueGatewayEvent,
  insertWebMessage,
  listWebMessages,
  markGatewayEventProcessing,
  nextGatewayEvent,
  nextGatewayRetry,
  nextWebMessages,
  recoverGatewayEvents,
  recoverWebMessages,
  saveWidget,
} from '../src/storage';
import { startWebWorker, wakeWebWorker } from '../src/services/web-messages';

const settings = { enabled: true, domains: [], title: 'T', greeting: 'G', color: '#000000' };
let tenant: string;
let key: string;
const releases = new Map<string, () => void>();
const seen: Array<{ text: string; channel: unknown }> = [];

beforeAll(async () => {
  tenant = (await createEstablishment('A', 'worker@example.org', 'fake'))!;
  key = (await saveWidget(tenant, settings)).id;
  processMessage.mockImplementation(async (context) => {
    const text = context.messages[context.messages.length - 1].content as string;
    seen.push({ text, channel: context.metadata?.channel });
    if (text.startsWith('slow'))
      await new Promise<void>((resolve) => releases.set(text, resolve));
    if (text.startsWith('broken')) throw new Error('model failed');
    return { content: 'resposta ' + text };
  });
});

async function send(sender: string, text: string) {
  const id = randomUUID();
  await insertWebMessage(tenant, key, sender, id, text);
  return id;
}
async function status(sender: string, id: string) {
  return (await listWebMessages(key, sender)).find((item) => item.id === id)!.status;
}
async function until(check: () => boolean | Promise<boolean>) {
  for (let n = 0; n < 200; n++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('condition not reached');
}
const gatewayEvent = (id: string) => ({
  id,
  type: 'message.received' as const,
  occurred_at: new Date().toISOString(),
  external_customer_id: tenant,
  connection_id: 'conn_A',
  data: { message_id: id, from: '55111', kind: 'text' as const, text: 'Oi' },
});

test('neither lane takes or recovers the other lane’s rows', async () => {
  const webRunning = await send('lane', 'interrupted');
  await markGatewayEventProcessing(webRunning);
  const webWaiting = await send('lane-2', 'waiting');
  await enqueueGatewayEvent(gatewayEvent('evt_lane_1'), '{}');
  await enqueueGatewayEvent(gatewayEvent('evt_lane_2'), '{}');
  await markGatewayEventProcessing('evt_lane_1');

  expect((await nextWebMessages(10)).map((item) => item.id)).toEqual([webWaiting]);
  await recoverGatewayEvents();
  expect(await status('lane', webRunning)).toBe('processing');
  expect((await nextGatewayEvent())?.id).toBeUndefined();
  await recoverWebMessages();
  expect(await status('lane', webRunning)).toBe('failed');
  await enqueueGatewayEvent({ ...gatewayEvent('evt_free'), connection_id: 'conn_B' }, '{}');
  expect((await nextGatewayEvent())?.id).toBe('evt_free');
  expect(await nextGatewayRetry()).toBe(0);
});

test('answers concurrently, one at a time per conversation, and moves past failures', async () => {
  // Expired while the server was down.
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() - 11 * 60 * 1000);
  const stale = await send('stale', 'old');
  clock.mockRestore();
  const interrupted = await send('restart', 'was running');
  await markGatewayEventProcessing(interrupted);
  await startWebWorker();
  expect(await status('restart', interrupted)).toBe('failed');
  expect(await status('stale', stale)).toBe('failed');

  const slow = await send('a', 'slow a');
  const queued = await send('a', 'after a');
  const quick = await send('b', 'quick b');
  wakeWebWorker();
  await until(async () => (await status('b', quick)) === 'done');
  expect(await status('a', slow)).toBe('processing');
  expect(await status('a', queued)).toBe('pending');
  releases.get('slow a')!();
  await until(async () => (await status('a', queued)) === 'done');

  const broken = await send('c', 'broken');
  const next = await send('c', 'next');
  wakeWebWorker();
  await until(async () => (await status('c', next)) === 'done');
  expect(await status('c', broken)).toBe('failed');
  expect(seen.filter((item) => item.text === 'broken')).toHaveLength(1);
  expect(seen.every((item) => item.channel === 'web')).toBe(true);
  expect((await listWebMessages(key, 'b'))[0].reply).toBe('resposta quick b');
});

test('runs at most four conversations and skips disabled widgets', async () => {
  const ids: string[] = [];
  for (let n = 0; n < 5; n++) ids.push(await send('many' + n, 'slow ' + n));
  wakeWebWorker();
  await until(() => releases.has('slow 3'));
  expect(await status('many4', ids[4])).toBe('pending');
  await saveWidget(tenant, { ...settings, enabled: false });
  const calls = processMessage.mock.calls.length;
  for (let n = 0; n < 4; n++) releases.get('slow ' + n)!();
  await until(async () => (await status('many4', ids[4])) === 'failed');
  expect(processMessage).toHaveBeenCalledTimes(calls);
});
