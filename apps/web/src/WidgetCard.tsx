import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiError, type WidgetSettings } from './api';

type Props = {
  widget?: WidgetSettings;
  status: ReactNode;
  onSave: (value: WidgetSettings) => void;
};

function ChatIcon() {
  return (
    <svg width="30" height="30" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 5h16v11H9l-5 4V5Z" stroke="#2e7950" strokeWidth="2" strokeLinejoin="round" />
      <path d="M8 10.5h.01M12 10.5h.01M16 10.5h.01" stroke="#2e7950" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

export function WidgetCard({ widget, status, onSave }: Props) {
  const [open, setOpen] = useState(false);
  const domains = widget?.domains.length ?? 0;
  return (
    <article className="integration-card">
      <div className="card-top">
        <div className="app-icon widget-icon">
          <ChatIcon />
        </div>
        {status}
      </div>
      <div className="card-copy">
        <span className="card-category">SITE</span>
        <h3>Chat no site</h3>
        <p>Coloque o assistente no seu site para atender quem o visita.</p>
      </div>
      <div className="card-footer">
        <div className="card-detail">
          {widget?.status === 'connected'
            ? domains === 1
              ? '1 domínio autorizado'
              : `${domains} domínios autorizados`
            : 'Basta uma linha de código'}
        </div>
        <button
          className="action"
          disabled={!widget || widget.status === 'unconfigured'}
          onClick={() => setOpen(true)}
        >
          Configurar{' '}
          <span aria-hidden="true" className="arrow">
            ↗
          </span>
        </button>
      </div>
      {open && widget && (
        <WidgetDialog widget={widget} onSave={onSave} onClose={() => setOpen(false)} />
      )}
    </article>
  );
}

function WidgetDialog({
  widget,
  onSave,
  onClose,
}: {
  widget: WidgetSettings;
  onSave: (value: WidgetSettings) => void;
  onClose: () => void;
}) {
  const [enabled, setEnabled] = useState(widget.enabled);
  const [domains, setDomains] = useState(widget.domains.join('\n'));
  const [title, setTitle] = useState(widget.title);
  const [greeting, setGreeting] = useState(widget.greeting);
  const [color, setColor] = useState(widget.color);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string }>();
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef(true);

  useEffect(() => {
    active.current = true;
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    return () => {
      active.current = false;
    };
  }, []);

  const list = domains
    .split(/[\s,]+/)
    .map((domain) => domain.trim())
    .filter(Boolean);
  const snippet = widget.key
    ? `<script async src="${window.location.origin}/widget.js" data-key="${widget.key}"></script>`
    : '';

  async function save(event: FormEvent) {
    event.preventDefault();
    if (enabled && !list.length) {
      setMessage({ type: 'error', text: 'Informe ao menos um domínio para ativar o chat.' });
      return;
    }
    if (list.length > 10) {
      setMessage({ type: 'error', text: 'Informe no máximo 10 domínios.' });
      return;
    }
    setBusy(true);
    setMessage(undefined);
    try {
      const value = await api<WidgetSettings>(
        '/api/integrations/widget',
        { enabled, domains: list, title: title.trim(), greeting: greeting.trim(), color },
        'PUT',
      );
      // The account may have changed while the request was in flight.
      if (!active.current) return;
      onSave(value);
      setDomains(value.domains.join('\n'));
      setMessage({ type: 'success', text: 'Configurações salvas.' });
    } catch (error) {
      if (!active.current) return;
      setMessage({
        type: 'error',
        text:
          error instanceof ApiError && error.status === 400
            ? 'Confira os campos. Cada domínio deve começar com https:// e não ter caminho.'
            : 'Não foi possível salvar as configurações.',
      });
    } finally {
      if (active.current) setBusy(false);
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(snippet);
      setMessage({ type: 'success', text: 'Código copiado.' });
    } catch {
      setMessage({ type: 'error', text: 'Não foi possível copiar. Selecione o código e copie.' });
    }
  }

  return (
    <dialog
      ref={dialog}
      className="modal"
      aria-labelledby="widget-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <button type="button" className="modal-close" aria-label="Fechar" onClick={onClose}>
        ×
      </button>
      <span className="section-kicker">SITE</span>
      <h2 id="widget-dialog-title">Chat no site</h2>
      <p>Escolha onde o chat pode aparecer e como ele se apresenta.</p>
      <form onSubmit={(event) => void save(event)} className="stacked-form widget-form">
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
          />
          Ativar o chat no site
        </label>
        <label htmlFor="widget-domains">Domínios autorizados</label>
        <textarea
          id="widget-domains"
          value={domains}
          onChange={(event) => setDomains(event.target.value)}
          rows={3}
          placeholder="https://www.seusite.com.br"
          aria-describedby="widget-domains-hint"
        />
        <p className="field-hint" id="widget-domains-hint">
          Um por linha, até 10, começando com https://. Para testes, use http://localhost.
        </p>
        <label htmlFor="widget-title">Título</label>
        <input
          id="widget-title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={60}
          required
        />
        <label htmlFor="widget-greeting">Saudação</label>
        <textarea
          id="widget-greeting"
          value={greeting}
          onChange={(event) => setGreeting(event.target.value)}
          maxLength={300}
          rows={2}
          required
        />
        <label htmlFor="widget-color">Cor</label>
        <input
          id="widget-color"
          type="color"
          value={color}
          onChange={(event) => setColor(event.target.value)}
        />
        {snippet && (
          <>
            <label htmlFor="widget-snippet">Código para o seu site</label>
            <textarea
              id="widget-snippet"
              className="snippet"
              readOnly
              rows={4}
              value={snippet}
              onFocus={(event) => event.target.select()}
            />
            <p className="field-hint">Cole antes de fechar a tag body das páginas do site.</p>
            <button type="button" className="action copy-button" onClick={() => void copy()}>
              Copiar código
            </button>
          </>
        )}
        {message && (
          <div className={'notice modal-error ' + message.type} role="status">
            {message.text}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Voltar
          </button>
          <button
            className="primary"
            disabled={busy || !title.trim() || !greeting.trim()}
          >
            {busy ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
