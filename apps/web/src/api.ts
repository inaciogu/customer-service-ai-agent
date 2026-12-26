export type ConnectionStatus = 'connected' | 'disconnected' | 'unconfigured' | 'revoked';
export type Connection = { status: ConnectionStatus; label?: string };
export type WidgetSettings = Connection & {
  key?: string;
  enabled: boolean;
  domains: string[];
  title: string;
  greeting: string;
  color: string;
};
export type SignupSession = {
  id: string;
  expires_at: string;
  embedded_signup: { app_id: string; config_id: string };
};
export type Establishment = { id: string; name: string; instructions: string };
export type Session = { authenticated: boolean; email?: string; establishment?: Establishment };
let activeEstablishmentId: string | undefined;

export function setActiveEstablishment(id?: string) {
  activeEstablishmentId = id;
}

export class ApiError extends Error {
  constructor(public readonly status: number) {
    super('Não foi possível concluir a solicitação. Tente novamente.');
  }
}

export async function api<T>(
  url: string,
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
): Promise<T> {
  const scoped = /^\/api\/(integrations(?:\/|$)|documents(?:\/|$)|establishment(?:\/|$))/.test(url);
  const establishmentId = activeEstablishmentId;
  const headers: Record<string, string> = {};
  if (method !== 'GET') headers['Content-Type'] = 'application/json';
  if (scoped && establishmentId) headers['X-Establishment-Id'] = establishmentId;
  const response = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers,
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  if (!response.ok) {
    // A late response from the previous account must not clear a new session.
    const isCurrentAccount = !scoped || establishmentId === activeEstablishmentId;
    if (
      response.status === 401 &&
      isCurrentAccount &&
      url !== '/api/session' &&
      url !== '/api/register'
    ) {
      window.dispatchEvent(new Event('session-expired'));
    }
    if (
      response.status === 403 &&
      scoped &&
      isCurrentAccount &&
      response.headers.get('X-Account-Changed') === 'true'
    )
      window.dispatchEvent(new Event('account-changed'));
    throw new ApiError(response.status);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}
