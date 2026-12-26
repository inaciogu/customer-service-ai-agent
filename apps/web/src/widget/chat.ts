export type ItemStatus = 'sending' | 'unsent' | 'pending' | 'answered' | 'failed';
export type Item = { id: string; text: string; reply: string | null; status: ItemStatus };
export type ChatState = { items: Item[]; notice: string };
export type Visitor = { token: () => string; rotate: () => void };

const firstDelay = 1000;
const maxDelay = 10_000;
const offline = 'Você parece estar sem conexão. Tente novamente.';
const unavailable = 'Este chat não está disponível no momento.';

function randomHex(bytes: number) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}
// crypto.randomUUID only exists in secure contexts.
export function newId() {
  const hex = randomHex(16);
  const variant = ((parseInt(hex[16], 16) & 3) | 8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20)}`;
}

/** The anonymous visitor token, kept in memory when storage is blocked. */
export function createVisitor(key: string, storage: () => Storage = () => localStorage): Visitor {
  const name = `assistant-widget-visitor:${key}`;
  let current = '';
  const save = () => {
    try {
      storage().setItem(name, current);
    } catch {
      // Private modes and blocked third-party storage keep the token in memory only.
    }
  };
  const rotate = () => {
    current = randomHex(32);
    save();
  };
  return {
    token() {
      if (current) return current;
      try {
        const stored = storage().getItem(name);
        if (stored && /^[a-f0-9]{64}$/.test(stored)) current = stored;
      } catch {
        // Fall through to a new token.
      }
      if (!current) rotate();
      return current;
    },
    rotate,
  };
}

/** Black or white, whichever contrasts more with the chosen color. */
export function readableText(color: string): '#000000' | '#ffffff' {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const channel = parseInt(color.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? '#000000' : '#ffffff';
}

const retryAfter = (response: Response) => Number(response.headers.get('Retry-After')) || 60;
const busy = (seconds: number) =>
  `Muitas mensagens em pouco tempo. Aguarde ${
    seconds < 90 ? `${seconds} segundos` : `${Math.ceil(seconds / 60)} minutos`
  } e tente novamente.`;

export function createChat(key: string, visitor: Visitor, onChange: (state: ChatState) => void) {
  let items: Item[] = [];
  let notice = '';
  // Failed messages that were sent again under a new id.
  const replaced = new Set<string>();
  // Responses from before a reset are ignored.
  let epoch = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let polling = false;
  let delay = firstDelay;

  const emit = () => onChange({ items: [...items], notice });
  const update = (id: string, status: ItemStatus) => {
    items = items.map((item) => (item.id === id ? { ...item, status } : item));
  };
  const request = (body?: unknown) =>
    fetch(`/api/widget/${key}/messages`, {
      method: body ? 'POST' : 'GET',
      credentials: 'omit',
      headers: {
        'X-Widget-Visitor': visitor.token(),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });

  // Polls only while an answer is outstanding, backing off as it waits.
  function schedule() {
    if (timer || polling || !items.some((item) => item.status === 'pending')) return;
    timer = setTimeout(async () => {
      timer = undefined;
      polling = true;
      const started = epoch;
      const wait = await refresh();
      if (started !== epoch) return;
      polling = false;
      if (wait === null) return;
      delay = Math.max(wait, Math.min(delay * 1.5, maxDelay));
      schedule();
    }, delay);
  }
  function stopTimer() {
    if (timer) clearTimeout(timer);
    timer = undefined;
  }

  /** Returns the minimum wait before the next request, or null to stop polling. */
  async function refresh(): Promise<number | null> {
    const started = epoch;
    try {
      const response = await request();
      if (started !== epoch) return null;
      if (response.status === 429) return retryAfter(response) * 1000;
      if (response.status === 404) {
        notice = unavailable;
        emit();
        return null;
      }
      if (!response.ok) return 0;
      const { messages } = (await response.json()) as { messages: Item[] };
      if (started !== epoch) return null;
      const server = messages.filter((item) => !replaced.has(item.id));
      const known = new Set(server.map((item) => item.id));
      const local = items.filter((item) => !known.has(item.id));
      const settled = (item: Item) => item.status === 'answered' || item.status === 'failed';
      items = [...local.filter(settled), ...server, ...local.filter((item) => !settled(item))];
      if (notice === offline) notice = '';
      emit();
      return 0;
    } catch {
      if (started !== epoch) return null;
      notice = offline;
      emit();
      return 0;
    }
  }

  async function post(id: string, text: string) {
    const started = epoch;
    let status: ItemStatus = 'unsent';
    let problem = offline;
    try {
      const response = await request({ id, text });
      if (response.ok) [status, problem] = ['pending', ''];
      else if (response.status === 429) problem = busy(retryAfter(response));
      else if (response.status === 404) problem = unavailable;
      else {
        // A conflicting id can never be accepted, so the next attempt needs a new one.
        if (response.status === 409) status = 'failed';
        problem = 'Não foi possível enviar sua mensagem. Tente novamente.';
      }
    } catch {
      // Keep the offline message.
    }
    if (started !== epoch) return;
    // A poll may already have delivered this message's final state.
    if (items.some((item) => item.id === id && item.status === 'sending')) update(id, status);
    notice = problem;
    emit();
    if (status === 'pending') {
      stopTimer();
      delay = firstDelay;
      schedule();
    }
  }

  function send(text: string) {
    const value = text.trim();
    if (!value) return Promise.resolve();
    const id = newId();
    items = [...items, { id, text: value, reply: null, status: 'sending' }];
    notice = '';
    emit();
    return post(id, value);
  }

  return {
    send,
    async load() {
      await refresh();
      schedule();
    },
    /** An unsent message keeps its id; a failed answer is asked again under a new one. */
    retry(id: string) {
      const item = items.find((entry) => entry.id === id);
      if (item?.status === 'unsent') {
        update(id, 'sending');
        notice = '';
        emit();
        return post(id, item.text);
      }
      if (item?.status === 'failed') {
        replaced.add(id);
        items = items.filter((entry) => entry.id !== id);
        return send(item.text);
      }
      return Promise.resolve();
    },
    reset() {
      epoch++;
      stopTimer();
      polling = false;
      delay = firstDelay;
      items = [];
      notice = '';
      replaced.clear();
      visitor.rotate();
      emit();
    },
    stop() {
      epoch++;
      stopTimer();
      polling = false;
    },
  };
}
