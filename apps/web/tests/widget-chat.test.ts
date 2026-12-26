import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createChat,
  createVisitor,
  newId,
  readableText,
  type ChatState,
} from '../src/widget/chat';

const visitor = { token: () => 'a'.repeat(64), rotate: vi.fn() };
const fetchMock = vi.fn();
let server: Array<{ id: string; text: string; reply: string | null; status: string }>;
let state: ChatState;
const json = (messages: unknown) => new Response(JSON.stringify({ messages }));
const posts = () =>
  fetchMock.mock.calls
    .filter(([, init]) => init.method === 'POST')
    .map(([, init]) => JSON.parse(init.body));
const gets = () => fetchMock.mock.calls.filter(([, init]) => init.method === 'GET').length;
const accept = async (_url: string, init: RequestInit) =>
  init.method === 'POST' ? new Response(null, { status: 202 }) : json(server);
const chat = () => createChat('web_key', visitor, (next) => (state = next));

beforeEach(() => {
  vi.useFakeTimers();
  server = [];
  fetchMock.mockReset().mockImplementation(accept);
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('widget conversation', () => {
  it('polls with backoff only while an answer is pending', async () => {
    const current = chat();
    await current.load();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(gets()).toBe(1);
    await current.send(' Oi ');
    const [{ id, text }] = posts();
    expect(text).toBe('Oi');
    server = [{ id, text, reply: null, status: 'pending' }];
    await vi.advanceTimersByTimeAsync(999);
    expect(gets()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(gets()).toBe(2);
    await vi.advanceTimersByTimeAsync(1499);
    expect(gets()).toBe(2);
    server = [{ id, text, reply: 'Olá', status: 'answered' }];
    await vi.advanceTimersByTimeAsync(1);
    expect(gets()).toBe(3);
    expect(state.items).toEqual(server);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(gets()).toBe(3);
  });

  it('reuses the id after a network failure', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    const current = chat();
    await current.send('Oi');
    expect(state.items[0].status).toBe('unsent');
    expect(state.notice).toContain('sem conexão');
    await current.retry(state.items[0].id);
    const [first, second] = posts();
    expect(second).toEqual(first);
    expect(state.items[0].status).toBe('pending');
    expect(state.notice).toBe('');
  });

  it('uses a new id after a failed answer and hides the replaced message', async () => {
    const current = chat();
    await current.send('Oi');
    const id = posts()[0].id;
    server = [{ id, text: 'Oi', reply: null, status: 'failed' }];
    await vi.advanceTimersByTimeAsync(1000);
    expect(state.items[0].status).toBe('failed');
    await current.retry(id);
    const second = posts()[1];
    expect(second.id).not.toBe(id);
    server.push({ id: second.id, text: 'Oi', reply: null, status: 'pending' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(state.items.map((item) => item.id)).toEqual([second.id]);
  });

  it('explains a rate limit and ignores responses after a new conversation', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { 'Retry-After': '30' } }),
    );
    const current = chat();
    await current.send('Oi');
    expect(state.notice).toContain('30 segundos');
    let respond!: (response: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => (respond = resolve)));
    const pending = current.send('outra');
    current.reset();
    respond(new Response(null, { status: 202 }));
    await pending;
    expect(state).toEqual({ items: [], notice: '' });
    expect(visitor.rotate).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(gets()).toBe(0);
  });
});

describe('widget helpers', () => {
  it('keeps the visitor token in storage or, when blocked, in memory', () => {
    const values = new Map<string, string>();
    const storage = () =>
      ({
        getItem: (name: string) => values.get(name) ?? null,
        setItem: (name: string, value: string) => void values.set(name, value),
      }) as Storage;
    const token = createVisitor('web_key', storage).token();
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(createVisitor('web_key', storage).token()).toBe(token);
    const blocked = createVisitor('web_key', () => {
      throw new Error('SecurityError');
    });
    const memory = blocked.token();
    expect(blocked.token()).toBe(memory);
    blocked.rotate();
    expect(blocked.token()).not.toBe(memory);
  });

  it('builds version 4 ids and picks readable text colors', () => {
    expect(newId()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(readableText('#1f553d')).toBe('#ffffff');
    expect(readableText('#ffe600')).toBe('#000000');
  });
});
