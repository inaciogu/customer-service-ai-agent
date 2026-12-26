import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  api,
  ApiError,
  setActiveEstablishment,
  type Connection,
  type Establishment,
  type Session,
  type SignupSession,
  type WidgetSettings,
} from './api';
import { AccountPanel } from './AccountPanel';
import { WidgetCard } from './WidgetCard';
import { launchEmbeddedSignup, loadMetaSdk } from './embedded-signup';
import './styles.css';

type MetaSdk = Awaited<ReturnType<typeof loadMetaSdk>>;
type Prepared = { session: SignupSession; sdk: MetaSdk };
type Notice = { type: 'success' | 'error'; text: string };

function Mark() {
  return (
    <span className="mark" aria-hidden="true">
      <svg viewBox="0 0 32 32" fill="none">
        <path
          d="M8 20V12a8 8 0 0 1 16 0v8a4 4 0 0 1-4 4h-8a4 4 0 0 1-4-4Z"
          stroke="currentColor"
          strokeWidth="2"
        />
        <path
          d="M12 16h.01M20 16h.01M13 20c1.7 1.4 4.3 1.4 6 0"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}
function Arrow() {
  return (
    <span aria-hidden="true" className="arrow">
      ↗
    </span>
  );
}
function GoogleIcon() {
  return (
    <svg width="30" height="30" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M43.6 24.5c0-1.5-.1-2.9-.4-4.3H24v8.1h11a9.4 9.4 0 0 1-4.1 6.1v5.3h6.6c3.9-3.6 6.1-8.8 6.1-15.2Z"
      />
      <path
        fill="#34A853"
        d="M24 44.5c5.5 0 10.2-1.8 13.5-4.8l-6.6-5.3c-1.8 1.2-4.1 2-6.9 2-5.3 0-9.8-3.6-11.4-8.4H5.8v5.5A20.4 20.4 0 0 0 24 44.5Z"
      />
      <path
        fill="#FBBC05"
        d="M12.6 28a12.3 12.3 0 0 1 0-8V14.5H5.8a20.4 20.4 0 0 0 0 19L12.6 28Z"
      />
      <path
        fill="#EA4335"
        d="M24 11.6c3 0 5.7 1 7.8 3l5.8-5.8A19.7 19.7 0 0 0 24 3.5a20.4 20.4 0 0 0-18.2 11l6.8 5.5c1.6-4.8 6.1-8.4 11.4-8.4Z"
      />
    </svg>
  );
}
function WhatsappIcon() {
  return (
    <svg width="32" height="32" viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path fill="#28B968" d="M16 2.8a13 13 0 0 0-11.2 19.6L3 29l6.8-1.8A13 13 0 1 0 16 2.8Z" />
      <path
        fill="#fff"
        d="M22.2 18.5c-.3-.1-1.8-.9-2.1-1-.3-.1-.5-.1-.7.2-.2.3-.8 1-1 1.2-.2.2-.4.2-.7.1-.3-.2-1.3-.5-2.4-1.5-.9-.8-1.5-1.8-1.7-2.1-.2-.3 0-.5.1-.6l.5-.6.3-.5c.1-.2 0-.4 0-.6l-1-2.3c-.3-.6-.5-.5-.7-.5h-.6c-.2 0-.6.1-.9.4-.3.3-1.2 1.2-1.2 2.9s1.2 3.4 1.4 3.7c.2.2 2.5 3.8 6 5.2.8.3 1.5.5 2 .6.8.2 1.5.2 2.1.1.6-.1 1.8-.8 2.1-1.5.3-.8.3-1.4.2-1.5-.1-.2-.3-.3-.7-.5Z"
      />
    </svg>
  );
}
function Status({ connection }: { connection?: Connection }) {
  const labels: Record<Connection['status'], string> = {
    connected: 'Conectado',
    disconnected: 'Não conectado',
    unconfigured: 'Indisponível',
    revoked: 'Reconexão necessária',
  };
  return (
    <span className={'status ' + (connection?.status === 'connected' ? 'connected' : '')}>
      <span className="dot" />
      {connection ? labels[connection.status] : 'Verificando'}
    </span>
  );
}

function App() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [registering, setRegistering] = useState(false);
  const [identity, setIdentity] = useState<Session>();
  const accountVersion = useRef(0);
  const googleReturn = useRef<string | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);
  const [google, setGoogle] = useState<Connection>();
  const [whatsapp, setWhatsapp] = useState<Connection>();
  const [widget, setWidget] = useState<WidgetSettings>();
  const [prepared, setPrepared] = useState<Prepared>();
  const [preparing, setPreparing] = useState(false);
  const [signupOpen, setSignupOpen] = useState(false);
  const [prepareError, setPrepareError] = useState('');
  const [busy, setBusy] = useState<'google' | 'whatsapp'>();
  const [notice, setNotice] = useState<Notice>();
  const abort = useRef<AbortController | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const prepVersion = useRef(0);

  const refresh = useCallback(async () => {
    const version = accountVersion.current;
    const results = await Promise.allSettled([
      api<Connection>('/api/integrations/google'),
      api<Connection>('/api/integrations/whatsapp'),
      api<WidgetSettings>('/api/integrations/widget'),
    ]);
    if (version !== accountVersion.current) return;
    if (results[0].status === 'fulfilled') {
      setGoogle(results[0].value);
      if (googleReturn.current === 'connected') {
        setNotice(
          results[0].value.status === 'connected'
            ? { type: 'success', text: 'Google Calendar conectado com sucesso.' }
            : {
                type: 'error',
                text: 'Não foi possível confirmar a conexão com o Google Calendar.',
              },
        );
        googleReturn.current = null;
      }
    }
    if (results[1].status === 'fulfilled') setWhatsapp(results[1].value);
    if (results[2].status === 'fulfilled') setWidget(results[2].value);
    if (results.some((result) => result.status === 'rejected'))
      setNotice({
        type: 'error',
        text: 'Não foi possível carregar todas as conexões. Atualize a página para tentar novamente.',
      });
  }, []);
  useEffect(() => {
    const expireSession = () => {
      accountVersion.current++;
      setActiveEstablishment(undefined);
      setIdentity(undefined);
      setPassword('');
      abort.current?.abort();
      prepVersion.current++;
      setPrepared(undefined);
      setSignupOpen(false);
      setGoogle(undefined);
      setWhatsapp(undefined);
      setWidget(undefined);
      setAuthenticated(false);
      setNotice({ type: 'error', text: 'Sua sessão expirou. Entre novamente.' });
    };
    const accountChanged = () => {
      expireSession();
      setNotice({
        type: 'error',
        text: 'A conta foi alterada em outra aba. Atualize a página para continuar.',
      });
    };
    window.addEventListener('session-expired', expireSession);
    window.addEventListener('account-changed', accountChanged);
    api<Session>('/api/session')
      .then((result) => {
        setIdentity(result.authenticated ? result : undefined);
        setActiveEstablishment(result.establishment?.id);
        setAuthenticated(result.authenticated);
      })
      .catch(() => {
        setAuthenticated(false);
        setNotice({
          type: 'error',
          text: 'Não foi possível verificar sua sessão. Confira se o servidor está disponível.',
        });
      });
    const result = new URLSearchParams(window.location.search).get('google');
    if (result) {
      if (result === 'connected') googleReturn.current = result;
      else if (result === 'cancelled')
        setNotice({ type: 'error', text: 'A conexão com o Google foi cancelada.' });
      else
        setNotice({
          type: 'error',
          text: 'Não foi possível conectar o Google Calendar. Tente novamente.',
        });
      window.history.replaceState({}, '', window.location.pathname);
    }
    return () => {
      window.removeEventListener('session-expired', expireSession);
      window.removeEventListener('account-changed', accountChanged);
      abort.current?.abort();
      prepVersion.current++;
    };
  }, []);
  useEffect(() => {
    if (authenticated) void refresh();
  }, [authenticated, refresh]);

  const prepare = useCallback(async () => {
    const version = ++prepVersion.current;
    setPreparing(true);
    setPrepareError('');
    setPrepared(undefined);
    try {
      const session = await api<SignupSession>('/api/integrations/whatsapp/start', {});
      const sdk = await loadMetaSdk(session.embedded_signup.app_id, 'v27.0');
      if (version === prepVersion.current) setPrepared({ session, sdk });
    } catch {
      if (version === prepVersion.current)
        setPrepareError('Não foi possível preparar a conexão com o WhatsApp. Tente novamente.');
    } finally {
      if (version === prepVersion.current) setPreparing(false);
    }
  }, []);
  useEffect(() => {
    if (signupOpen && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [signupOpen]);
  useEffect(() => {
    if (!prepared || !signupOpen) return;
    const delay = Math.max(0, new Date(prepared.session.expires_at).getTime() - Date.now() - 30000);
    const timer = window.setTimeout(() => void prepare(), delay);
    return () => window.clearTimeout(timer);
  }, [prepared, prepare, signupOpen]);

  function openSignup() {
    setSignupOpen(true);
    setNotice(undefined);
    void prepare();
  }
  function closeSignup() {
    abort.current?.abort();
    prepVersion.current++;
    setPrepared(undefined);
    setPreparing(false);
    setSignupOpen(false);
  }

  async function login(event: React.FormEvent) {
    event.preventDefault();
    setLoginBusy(true);
    setNotice(undefined);
    try {
      const result = await api<Session>(
        registering ? '/api/register' : '/api/session',
        registering
          ? { email: email.trim(), password, name: name.trim() }
          : { email: email.trim(), password },
      );
      if (!result.authenticated || !result.establishment) throw new Error('Invalid session');
      accountVersion.current++;
      setActiveEstablishment(result.establishment.id);
      setIdentity(result);
      setPassword('');
      setAuthenticated(true);
    } catch (error) {
      setNotice({
        type: 'error',
        text:
          registering && error instanceof ApiError && error.status === 409
            ? 'Já existe uma conta com este e-mail.'
            : registering
              ? 'Não foi possível criar sua conta. Verifique os dados e tente novamente.'
              : 'Não foi possível entrar. Confira seu e-mail e senha.',
      });
    } finally {
      setLoginBusy(false);
    }
  }
  async function logout() {
    try {
      await api('/api/session', {}, 'DELETE');
    } catch {
      setNotice({ type: 'error', text: 'Não foi possível sair. Tente novamente.' });
      return;
    }
    accountVersion.current++;
    setActiveEstablishment(undefined);
    setIdentity(undefined);
    setPassword('');
    setEmail('');
    setName('');
    setRegistering(false);
    abort.current?.abort();
    prepVersion.current++;
    setPrepared(undefined);
    setSignupOpen(false);
    setGoogle(undefined);
    setWhatsapp(undefined);
    setWidget(undefined);
    setAuthenticated(false);
    setNotice(undefined);
  }
  async function connectGoogle() {
    const version = accountVersion.current;
    setBusy('google');
    setNotice(undefined);
    try {
      const result = await api<{ url: string }>('/api/integrations/google/start', {});
      if (version !== accountVersion.current) return;
      window.location.assign(result.url);
    } catch {
      if (version !== accountVersion.current) return;
      setNotice({
        type: 'error',
        text: 'Não foi possível iniciar a conexão com o Google Calendar.',
      });
      setBusy(undefined);
    }
  }
  async function connectWhatsapp() {
    const version = accountVersion.current;
    if (!prepared) {
      void prepare();
      return;
    }
    if (new Date(prepared.session.expires_at).getTime() <= Date.now()) {
      void prepare();
      return;
    }
    setBusy('whatsapp');
    setNotice(undefined);
    const controller = new AbortController();
    abort.current = controller;
    // Calling the SDK before any await keeps the popup tied to the user's click.
    const pending = launchEmbeddedSignup(
      prepared.sdk,
      prepared.session.embedded_signup.config_id,
      controller.signal,
    );
    setPrepared(undefined);
    const result = await pending;
    if (version !== accountVersion.current) return;
    setSignupOpen(false);
    if (result.status === 'completed') {
      try {
        const connection = await api<Connection>('/api/integrations/whatsapp/complete', {
          id: prepared.session.id,
          code: result.code,
          phone_number_id: result.phoneNumberId,
          waba_ids: result.messagingAccountIds,
        });
        if (version !== accountVersion.current) return;
        setWhatsapp(connection);
        setNotice(
          connection.status === 'connected'
            ? { type: 'success', text: 'WhatsApp conectado com sucesso.' }
            : {
                type: 'error',
                text: 'A conexão do WhatsApp ainda não está ativa. Confira o número e tente novamente.',
              },
        );
      } catch {
        if (version !== accountVersion.current) return;
        setNotice({
          type: 'error',
          text: 'Não foi possível confirmar a conexão. Atualize a página para verificar o status antes de tentar novamente.',
        });
        await refresh();
      }
    } else if (result.status === 'wrong_account')
      setNotice({
        type: 'error',
        text: 'Escolha o número que já usa no aplicativo WhatsApp Business para continuar.',
      });
    else if (result.status === 'failed')
      setNotice({
        type: 'error',
        text: 'Não foi possível concluir a conexão com a Meta. Tente novamente.',
      });
    else setNotice({ type: 'error', text: 'A conexão com o WhatsApp foi cancelada.' });
    setBusy(undefined);
    abort.current = null;
  }
  const connected = [google, whatsapp, widget].filter((item) => item?.status === 'connected').length;
  const countLabel = `${connected} de 3 conectadas`;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a href="/" className="brand">
          <Mark />
          <span>
            assistente<span className="brand-dot">.</span>
          </span>
        </a>
        <div className="side-section">
          <span className="side-label">ÁREA DE TRABALHO</span>
          <div className="nav-active">
            <span className="nav-icon">◈</span> Conexões <span className="nav-line" />
          </div>
        </div>
        <div className="sidebar-bottom">
          <div className="side-note-icon">✳</div>
          <p>
            Seu atendimento,
            <br />
            <strong>mais conectado.</strong>
          </p>
          <span>Suas ferramentas em um só lugar.</span>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="breadcrumb">
            <span>Área de trabalho</span>
            <span className="slash">/</span>
            <strong>{identity?.establishment?.name || 'Conexões'}</strong>
          </div>
          {authenticated && (
            <div className="identity">
              <span title={identity?.email}>{identity?.email}</span>
              <button className="logout" onClick={() => void logout()}>
                Sair <span aria-hidden="true">↗</span>
              </button>
            </div>
          )}
        </header>
        <div className="content">
          <div className="eyebrow">
            <span className="eyebrow-dot" /> SEU ESPAÇO DE TRABALHO
          </div>
          <div className="intro">
            <div>
              <h1>
                Suas conexões<span>.</span>
              </h1>
              <p>
                {authenticated
                  ? 'Escolha a conta do Google e o número do WhatsApp Business que deseja conectar.'
                  : 'Conecte as ferramentas que fazem parte da sua rotina.'}
              </p>
            </div>
            {authenticated && (
              <div className="connection-count">
                <span className="count-icon">✳</span>
                <span>
                  <strong>{countLabel}</strong>
                  <small>Suas integrações</small>
                </span>
              </div>
            )}
          </div>
          {notice && (
            <div className={'notice ' + notice.type} role="status">
              <span>{notice.type === 'success' ? '✓' : '!'}</span>
              {notice.text}
              <button aria-label="Fechar aviso" onClick={() => setNotice(undefined)}>
                ×
              </button>
            </div>
          )}
          {authenticated === null ? (
            <div className="loading">Carregando seu espaço…</div>
          ) : !authenticated ? (
            <section className="login-card">
              <div className="login-icon">
                <Mark />
              </div>
              <div>
                <span className="section-kicker">BEM-VINDO</span>
                <h2>{registering ? 'Crie seu espaço' : 'Entre no seu espaço'}</h2>
                <p>
                  {registering
                    ? 'Comece criando sua conta e seu estabelecimento.'
                    : 'Acesse as conexões e informações do seu estabelecimento.'}
                </p>
              </div>
              <form onSubmit={(event) => void login(event)} className="stacked-form">
                {registering && (
                  <>
                    <label htmlFor="signup-name">Nome do estabelecimento</label>
                    <input
                      id="signup-name"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      minLength={1}
                      maxLength={100}
                      required
                      autoComplete="organization"
                    />
                  </>
                )}
                <label htmlFor="email">E-mail</label>
                <input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  maxLength={254}
                  autoComplete="email"
                  required
                />
                <label htmlFor="password">Senha</label>
                <input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  minLength={registering ? 12 : undefined}
                  maxLength={128}
                  autoComplete={registering ? 'new-password' : 'current-password'}
                  required
                />
                {registering && <p className="field-hint">Use pelo menos 12 caracteres.</p>}
                <button
                  className="primary form-button"
                  disabled={loginBusy || (registering && !name.trim())}
                >
                  {loginBusy ? 'Aguarde…' : registering ? 'Criar conta' : 'Entrar'} <Arrow />
                </button>
              </form>
              <p className="auth-switch">
                {registering ? 'Já tem uma conta?' : 'Ainda não tem conta?'}{' '}
                <button
                  type="button"
                  onClick={() => {
                    setRegistering(!registering);
                    setPassword('');
                    setNotice(undefined);
                  }}
                >
                  {registering ? 'Entrar' : 'Criar conta'}
                </button>
              </p>
            </section>
          ) : (
            <>
              <div className="section-heading">
                <span className="section-kicker">INTEGRAÇÕES</span>
              </div>
              <div className="integration-grid">
                <article className="integration-card">
                  <div className="card-top">
                    <div className="app-icon google-icon">
                      <GoogleIcon />
                    </div>
                    <Status connection={google} />
                  </div>
                  <div className="card-copy">
                    <span className="card-category">AGENDA</span>
                    <h3>Google Calendar</h3>
                    <p>Conecte sua agenda para consultar horários e organizar seus agendamentos.</p>
                  </div>
                  <div className="card-footer">
                    <div className="card-detail">
                      {google?.status === 'connected'
                        ? google.label || 'Agenda conectada'
                        : 'Sua agenda sempre atualizada'}
                    </div>
                    <button
                      className="action"
                      disabled={!google || google.status === 'unconfigured' || busy === 'google'}
                      onClick={() => void connectGoogle()}
                    >
                      {busy === 'google'
                        ? 'Conectando…'
                        : google?.status === 'connected'
                          ? 'Reconectar'
                          : 'Conectar'}{' '}
                      <Arrow />
                    </button>
                  </div>
                </article>
                <article className="integration-card">
                  <div className="card-top">
                    <div className="app-icon whatsapp-icon">
                      <WhatsappIcon />
                    </div>
                    <Status connection={whatsapp} />
                  </div>
                  <div className="card-copy">
                    <span className="card-category">MENSAGENS</span>
                    <h3>WhatsApp Business</h3>
                    <p>Conecte seu número e continue usando o aplicativo WhatsApp Business.</p>
                  </div>
                  <div className="card-footer">
                    <div className="card-detail">
                      {whatsapp?.status === 'connected'
                        ? whatsapp.label || 'Número conectado'
                        : 'Seu número continua o mesmo'}
                    </div>
                    <button
                      className="action"
                      disabled={
                        !whatsapp ||
                        whatsapp.status === 'unconfigured' ||
                        whatsapp.status === 'connected' ||
                        busy === 'whatsapp'
                      }
                      onClick={openSignup}
                    >
                      {busy === 'whatsapp'
                        ? 'Conectando…'
                        : whatsapp?.status === 'connected'
                          ? 'Conectado'
                          : 'Conectar'}{' '}
                      <Arrow />
                    </button>
                  </div>
                </article>
                {identity?.establishment && (
                  <WidgetCard
                    key={identity.establishment.id}
                    widget={widget}
                    status={<Status connection={widget} />}
                    onSave={setWidget}
                  />
                )}
              </div>
              {identity?.establishment && (
                <AccountPanel
                  key={identity.establishment.id}
                  establishment={identity.establishment}
                  onSave={(establishment: Establishment) =>
                    setIdentity((current) =>
                      current?.establishment?.id === establishment.id
                        ? { ...current, establishment }
                        : current,
                    )
                  }
                />
              )}
              <div className="info-strip">
                <div className="info-icon">✦</div>
                <div>
                  <strong>Seu jeito de trabalhar continua o mesmo.</strong>
                  <p>
                    Ao conectar seu número, você pode continuar usando o aplicativo WhatsApp
                    Business no celular.
                  </p>
                </div>
              </div>
            </>
          )}
        </div>
        <footer>
          <span>
            ASSISTENTE <span className="footer-dot">●</span> CONEXÕES
          </span>
        </footer>
      </main>
      {signupOpen && (
        <dialog
          ref={dialog}
          className="modal"
          aria-labelledby="signup-title"
          onCancel={(event) => {
            event.preventDefault();
            closeSignup();
          }}
        >
          <button className="modal-close" aria-label="Fechar" onClick={closeSignup}>
            ×
          </button>
          <div className="app-icon whatsapp-icon">
            <WhatsappIcon />
          </div>
          <span className="section-kicker modal-kicker">WHATSAPP BUSINESS</span>
          <h2 id="signup-title">Conecte seu número</h2>
          <p>
            Você será direcionado à Meta para conectar o número que já usa no aplicativo WhatsApp
            Business.
          </p>
          <div className="modal-note">
            <span>✦</span> Você poderá continuar usando o WhatsApp Business no seu celular.
          </div>
          {prepareError && (
            <div className="notice error modal-error" role="alert">
              <span>!</span>
              {prepareError}
            </div>
          )}
          <div className="modal-actions">
            <button className="secondary" onClick={closeSignup}>
              Voltar
            </button>
            <button
              className="primary"
              disabled={preparing || busy === 'whatsapp'}
              onClick={() => (prepared ? void connectWhatsapp() : void prepare())}
            >
              {preparing
                ? 'Preparando…'
                : busy === 'whatsapp'
                  ? 'Conectando…'
                  : prepared
                    ? 'Continuar com a Meta'
                    : 'Tentar novamente'}{' '}
              <Arrow />
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
