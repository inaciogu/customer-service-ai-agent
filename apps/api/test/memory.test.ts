jest.mock('../src/config/env', () => ({ __esModule: true, default: { environment: 'test' } }));
jest.mock('../src/utils/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import {
  createEstablishment,
  enqueueGatewayEvent,
  markGatewayEventProcessing,
  saveGatewayReply,
  markGatewayEventDone,
  recentExchanges,
} from '../src/storage';
import { getConversations } from '../src/services/conversation.service';

let counter = 0;
async function exchange(tenant: string, connection: string, from: string, text: string) {
  const id = 'evt_memory_' + ++counter;
  await enqueueGatewayEvent(
    {
      id,
      type: 'message.received',
      occurred_at: new Date().toISOString(),
      external_customer_id: tenant,
      connection_id: connection,
      data: { message_id: id, from, kind: 'text', text },
    },
    '{}',
  );
  return {
    id,
    async answer() {
      await markGatewayEventProcessing(id);
      await saveGatewayReply(id, 'resposta ' + text);
      await markGatewayEventDone(id);
    },
  };
}

test('loads the last 20 answered exchanges of one tenant, connection and sender', async () => {
  const a = (await createEstablishment('A', 'memory-a@example.org', 'fake'))!;
  const b = (await createEstablishment('B', 'memory-b@example.org', 'fake'))!;
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() - 25 * 60 * 60 * 1000);
  await (await exchange(a, 'conn_A', '55111', 'ontem')).answer();
  clock.mockRestore();
  for (let n = 0; n < 22; n++) await (await exchange(a, 'conn_A', '55111', 'm' + n)).answer();
  await (await exchange(b, 'conn_A', '55111', 'outra empresa')).answer();
  await (await exchange(a, 'conn_B', '55111', 'outra conexão')).answer();
  await (await exchange(a, 'conn_A', '55222', 'outra pessoa')).answer();
  await exchange(a, 'conn_A', '55111', 'sem resposta');
  const current = await exchange(a, 'conn_A', '55111', 'atual');
  await current.answer();

  const history = await recentExchanges(a, 'conn_A', '55111', current.id);
  expect(history.map((item) => item.text)).toEqual(
    Array.from({ length: 20 }, (_, n) => 'm' + (n + 2)),
  );

  const conversations = getConversations(a);
  await conversations.restoreHistory('conversation', async () => history.slice(0, 1));
  expect(conversations.getOrCreateConversation('conversation').messages).toEqual([
    { role: 'user', content: 'm2' },
    { role: 'assistant', content: 'resposta m2' },
  ]);
  const load = jest.fn();
  await conversations.restoreHistory('conversation', load);
  expect(load).not.toHaveBeenCalled();
});
