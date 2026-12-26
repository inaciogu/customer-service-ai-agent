import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { createChat, createVisitor, readableText, type ChatState } from './chat';

type Settings = { title: string; greeting: string; color: string };

// The loader checks the origin and source of these; they carry no private data.
const tellHost = (type: 'ready' | 'open' | 'close') =>
  window.parent.postMessage({ source: 'assistant-widget', type }, '*');

export function Widget({ widgetKey }: { widgetKey: string }) {
  const [settings, setSettings] = useState<Settings>();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<ChatState>({ items: [], notice: '' });
  const [text, setText] = useState('');
  const chat = useRef<ReturnType<typeof createChat> | null>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    let active = true;
    const current = createChat(widgetKey, createVisitor(widgetKey), setState);
    chat.current = current;
    // Without a configuration the widget never reports ready, so the host shows nothing.
    fetch(`/api/widget/${widgetKey}/config`, { credentials: 'omit' })
      .then(async (response) => {
        if (!response.ok) return;
        const value = (await response.json()) as Settings;
        if (!active) return;
        setSettings(value);
        tellHost('ready');
        void current.load();
      })
      .catch(() => undefined);
    return () => {
      active = false;
      current.stop();
    };
  }, [widgetKey]);

  useEffect(() => {
    if (open) input.current?.focus();
    else if (wasOpen.current) launcher.current?.focus();
    if (open !== wasOpen.current) tellHost(open ? 'open' : 'close');
    wasOpen.current = open;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [open]);

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [state, open]);

  if (!settings) return null;
  const colors = {
    '--color': settings.color,
    '--on-color': readableText(settings.color),
  } as CSSProperties;
  const waiting = state.items.some((item) => item.status === 'pending');

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!text.trim()) return;
    void chat.current?.send(text);
    setText('');
    input.current?.focus();
  }

  if (!open)
    return (
      <button
        ref={launcher}
        type="button"
        className="launcher"
        style={colors}
        aria-label={`Abrir chat: ${settings.title}`}
        aria-expanded={false}
        onClick={() => setOpen(true)}
      >
        <svg width="30" height="30" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M4 5h16v11H9l-5 4V5Z"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    );

  return (
    <section className="panel" style={colors} role="dialog" aria-label={settings.title}>
      <header>
        <h1>{settings.title}</h1>
        <button
          type="button"
          className="header-button"
          onClick={() => {
            chat.current?.reset();
            setText('');
            input.current?.focus();
          }}
        >
          Nova conversa
        </button>
        <button
          type="button"
          className="header-button close"
          aria-label="Fechar chat"
          onClick={() => setOpen(false)}
        >
          ×
        </button>
      </header>
      <div ref={log} className="log" role="log" aria-live="polite" tabIndex={0} aria-label="Conversa">
        <p className="bubble assistant">{settings.greeting}</p>
        {state.items.map((item) => (
          <div key={item.id} className="exchange">
            <p className="bubble visitor">
              <span className="hidden">Você: </span>
              {item.text}
            </p>
            {item.reply !== null && <p className="bubble assistant">{item.reply}</p>}
            {(item.status === 'failed' || item.status === 'unsent') && (
              <p className="problem">
                {item.status === 'failed'
                  ? 'Não foi possível responder.'
                  : 'Mensagem não enviada.'}{' '}
                <button type="button" onClick={() => void chat.current?.retry(item.id)}>
                  Tentar novamente
                </button>
              </p>
            )}
          </div>
        ))}
        {waiting && (
          <p className="bubble assistant typing">
            <span className="hidden">Digitando…</span>
            <i aria-hidden="true" />
            <i aria-hidden="true" />
            <i aria-hidden="true" />
          </p>
        )}
      </div>
      <p className="notice" role="status">
        {state.notice}
      </p>
      <form onSubmit={submit}>
        <label htmlFor="message" className="hidden">
          Sua mensagem
        </label>
        <textarea
          id="message"
          ref={input}
          rows={2}
          maxLength={2000}
          value={text}
          placeholder="Escreva sua mensagem"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing)
              submit(event);
          }}
        />
        <button className="send" disabled={!text.trim()}>
          Enviar
        </button>
      </form>
    </section>
  );
}
