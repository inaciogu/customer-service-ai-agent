import { useEffect, useState, type FormEvent } from 'react';
import { api, type Establishment } from './api';

type Document = { id: string; title: string; content: string };

export function AccountPanel({
  establishment,
  onSave,
}: {
  establishment: Establishment;
  onSave: (value: Establishment) => void;
}) {
  const [name, setName] = useState(establishment.name);
  const [instructions, setInstructions] = useState(establishment.instructions);
  const [documents, setDocuments] = useState<Document[]>([]);
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    api<Document[]>('/api/documents')
      .then((value) => {
        if (active) setDocuments(value);
      })
      .catch(() => {
        if (active) {
          setMessage('Não foi possível carregar sua base de conhecimento.');
          setFailed(true);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [establishment.id]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const value = await api<Establishment>(
        '/api/establishment',
        { name: name.trim(), instructions },
        'PUT',
      );
      setName(value.name);
      setInstructions(value.instructions);
      onSave(value);
      setFailed(false);
      setMessage('Configurações salvas.');
    } catch {
      setFailed(true);
      setMessage('Não foi possível salvar as configurações.');
    } finally {
      setBusy(false);
    }
  }
  async function add(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const document = await api<Document>('/api/documents', { title: title.trim(), content });
      setDocuments((current) => [document, ...current]);
      setTitle('');
      setContent('');
      setFailed(false);
      setMessage('Conteúdo adicionado.');
    } catch {
      setFailed(true);
      setMessage('Não foi possível adicionar o conteúdo.');
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string) {
    setBusy(true);
    setMessage('');
    try {
      await api(`/api/documents/${encodeURIComponent(id)}`, {}, 'DELETE');
      setDocuments((current) => current.filter((item) => item.id !== id));
      setFailed(false);
      setMessage('Conteúdo removido.');
    } catch {
      setFailed(true);
      setMessage('Não foi possível remover o conteúdo.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="account-grid">
      <section className="settings-card">
        <span className="section-kicker">SEU ESTABELECIMENTO</span>
        <h2>Seu assistente</h2>
        <p>Conte como o assistente deve atender seus clientes.</p>
        <form onSubmit={(event) => void save(event)} className="stacked-form">
          <label htmlFor="establishment-name">Nome do estabelecimento</label>
          <input
            id="establishment-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            minLength={1}
            maxLength={100}
            required
          />
          <label htmlFor="instructions">Instruções do assistente</label>
          <textarea
            id="instructions"
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
            maxLength={4000}
            rows={5}
            placeholder="Por exemplo, como você gostaria que ele se apresentasse."
          />
          <button className="primary form-button" disabled={busy || !name.trim()}>
            Salvar alterações
          </button>
        </form>
      </section>
      <section className="settings-card">
        <span className="section-kicker">CONHECIMENTO</span>
        <h2>Informações do atendimento</h2>
        <p>Adicione informações que ajudem o assistente a responder seus clientes.</p>
        <form onSubmit={(event) => void add(event)} className="stacked-form">
          <label htmlFor="document-title">Título</label>
          <input
            id="document-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={150}
            required
            placeholder="Ex. Horário de funcionamento"
          />
          <label htmlFor="document-content">Informações</label>
          <textarea
            id="document-content"
            value={content}
            onChange={(event) => setContent(event.target.value)}
            maxLength={20000}
            rows={4}
            required
            placeholder="Escreva as informações aqui."
          />
          <button
            className="primary form-button"
            disabled={busy || !title.trim() || !content.trim()}
          >
            Adicionar informação
          </button>
        </form>
        {loading ? (
          <p className="document-empty">Carregando informações…</p>
        ) : documents.length === 0 ? (
          <p className="document-empty">Nenhuma informação adicionada ainda.</p>
        ) : (
          <ul className="document-list">
            {documents.map((item) => (
              <li key={item.id}>
                <details>
                  <summary>{item.title}</summary>
                  <p>{item.content}</p>
                </details>
                <button
                  type="button"
                  className="remove-button"
                  disabled={busy}
                  onClick={() => void remove(item.id)}
                  aria-label={`Remover ${item.title}`}
                >
                  Remover
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {message && (
        <div className={'notice account-notice ' + (failed ? 'error' : 'success')} role="status">
          {message}
        </div>
      )}
    </div>
  );
}
