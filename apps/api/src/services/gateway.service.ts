import axios from 'axios';
import crypto from 'crypto';
import { readIntegration, writeIntegration } from '../storage';
import config from '../config/env';

interface PendingSession {
  id: string;
  owner: string;
  expiresAt: string;
}
interface State {
  connectionId?: string;
  pending?: PendingSession;
}
interface GatewaySession {
  id: string;
  status: string;
  external_customer_id: string;
  connection_id?: string;
  expires_at: string;
  embedded_signup?: { app_id: string; config_id: string };
}
interface GatewayConnection {
  id: string;
  status: string;
  display_phone_number: string;
  external_customer_id?: string;
  authorized_at?: string;
}
export interface SignupResult {
  id: string;
  code: string;
  phone_number_id: string;
  waba_ids: string[];
}
export type IntegrationStatus = {
  status: 'connected' | 'disconnected' | 'unconfigured' | 'revoked';
  label?: string;
};

export class GatewayError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}

export class GatewayService {
  constructor(private readonly tenantId: string) {}
  private queue: Promise<unknown> = Promise.resolve();

  private get configured(): boolean {
    return Boolean(config.gateway.url && config.gateway.apiKey);
  }

  private owner(sessionId: string): string {
    return crypto.createHash('sha256').update(sessionId).digest('hex');
  }

  private async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const operation = this.queue.then(fn, fn);
    this.queue = operation.catch(() => undefined);
    return operation;
  }

  private async read(): Promise<State> {
    return (await readIntegration<State>(this.tenantId, 'whatsapp')) || {};
  }

  private async write(state: State): Promise<void> {
    await writeIntegration(this.tenantId, 'whatsapp', state);
  }

  private async request<T>(
    method: 'GET' | 'POST',
    endpoint: string,
    body?: object,
    idempotencyKey?: string,
  ): Promise<T> {
    try {
      const response = await axios.request<T>({
        method,
        url: `${config.gateway.url.replace(/\/+$/, '')}${endpoint}`,
        headers: {
          Authorization: `Bearer ${config.gateway.apiKey}`,
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        },
        maxRedirects: 0,
        data: body,
        timeout: 30000,
      });
      return response.data;
    } catch (error) {
      // Provider responses and request objects may contain credentials. Never log or expose them.
      if (axios.isAxiosError(error) && error.response) {
        const status = error.response.status;
        const code = error.response.data?.error?.code;
        throw new GatewayError(
          status >= 400 && status < 500 && status !== 401 && status !== 403 ? status : 502,
          typeof code === 'string' && /^[a-z_]{1,80}$/.test(code) ? code : 'gateway_error',
        );
      }
      throw new GatewayError(502, 'gateway_unavailable');
    }
  }

  private async reconcile(state: State): Promise<State> {
    if (!state.pending) return state;
    const session = await this.request<GatewaySession>(
      'GET',
      `/v1/connection-sessions/${encodeURIComponent(state.pending.id)}`,
    );
    if (session.external_customer_id !== this.tenantId)
      throw new GatewayError(502, 'gateway_customer_mismatch');
    if (session.status === 'completed' && session.connection_id) {
      state.connectionId = session.connection_id;
      delete state.pending;
      await this.write(state);
    } else if (session.status === 'expired' || session.status === 'failed') {
      delete state.pending;
      await this.write(state);
    }
    return state;
  }

  private async status(state: State): Promise<IntegrationStatus> {
    if (!state.connectionId) return { status: 'disconnected' };
    const connection = await this.request<GatewayConnection>(
      'GET',
      `/v1/connections/${encodeURIComponent(state.connectionId)}`,
    );
    if (connection.status === 'active')
      return { status: 'connected', label: connection.display_phone_number };
    return { status: 'revoked', label: connection.display_phone_number };
  }

  async assertActiveConnection(connectionId: string, occurredAt: string): Promise<boolean> {
    if (!this.configured) throw new GatewayError(503, 'gateway_unconfigured');
    const state = await this.read();
    if (state.connectionId !== connectionId) return false;
    const connection = await this.request<GatewayConnection>(
      'GET',
      `/v1/connections/${encodeURIComponent(connectionId)}`,
    );
    return (
      connection.id === connectionId &&
      connection.status === 'active' &&
      connection.external_customer_id === this.tenantId &&
      typeof connection.authorized_at === 'string' &&
      Number.isFinite(Date.parse(connection.authorized_at)) &&
      Date.parse(occurredAt) >= Date.parse(connection.authorized_at)
    );
  }

  async sendReply(
    eventId: string,
    connectionId: string,
    messageId: string,
    to: string,
    text: string,
  ): Promise<void> {
    const result = await this.request<{ id: string; status: string }>(
      'POST',
      `/v1/connections/${encodeURIComponent(connectionId)}/messages`,
      { external_customer_id: this.tenantId, in_reply_to: messageId, to, text },
      eventId,
    );
    if (!result.id || result.status !== 'accepted')
      throw new GatewayError(502, 'gateway_invalid_response');
  }

  async getStatus(): Promise<IntegrationStatus> {
    if (!this.configured) return { status: 'unconfigured' };
    return this.exclusive(async () => this.status(await this.reconcile(await this.read())));
  }

  async start(sessionId: string): Promise<{
    id: string;
    expires_at: string;
    embedded_signup: { app_id: string; config_id: string };
  }> {
    if (!this.configured) throw new GatewayError(503, 'gateway_unconfigured');
    return this.exclusive(async () => {
      const state = await this.reconcile(await this.read());
      const body: { external_customer_id: string; connection_id?: string } = {
        external_customer_id: this.tenantId,
      };
      if (state.connectionId) body.connection_id = state.connectionId;
      const session = await this.request<GatewaySession>('POST', '/v1/connection-sessions', body);
      if (
        session.external_customer_id !== this.tenantId ||
        !session.id ||
        !session.expires_at ||
        !session.embedded_signup?.app_id ||
        !session.embedded_signup.config_id
      ) {
        throw new GatewayError(502, 'gateway_invalid_response');
      }
      state.pending = {
        id: session.id,
        owner: this.owner(sessionId),
        expiresAt: session.expires_at,
      };
      await this.write(state);
      return {
        id: session.id,
        expires_at: session.expires_at,
        embedded_signup: session.embedded_signup,
      };
    });
  }

  async complete(sessionId: string, input: SignupResult): Promise<IntegrationStatus> {
    if (!this.configured) throw new GatewayError(503, 'gateway_unconfigured');
    return this.exclusive(async () => {
      const state = await this.read();
      if (
        !state.pending ||
        state.pending.id !== input.id ||
        state.pending.owner !== this.owner(sessionId)
      ) {
        throw new GatewayError(403, 'signup_session_invalid');
      }
      // A response can be lost after the gateway committed, so read before retrying.
      const current = await this.request<GatewaySession>(
        'GET',
        `/v1/connection-sessions/${encodeURIComponent(input.id)}`,
      );
      if (current.external_customer_id !== this.tenantId)
        throw new GatewayError(502, 'gateway_customer_mismatch');
      if (current.status === 'failed' || current.status === 'expired') {
        delete state.pending;
        await this.write(state);
        throw new GatewayError(409, 'signup_restart_required');
      }
      if (current.status === 'completed' && current.connection_id) {
        state.connectionId = current.connection_id;
        delete state.pending;
        await this.write(state);
      } else {
        const completed = await this.request<GatewaySession>(
          'POST',
          `/v1/connection-sessions/${encodeURIComponent(input.id)}/complete`,
          {
            code: input.code,
            phone_number_id: input.phone_number_id,
            waba_ids: input.waba_ids,
          },
        );
        if (
          completed.external_customer_id !== this.tenantId ||
          completed.status !== 'completed' ||
          !completed.connection_id
        ) {
          throw new GatewayError(502, 'gateway_invalid_response');
        }
        state.connectionId = completed.connection_id;
        delete state.pending;
        await this.write(state);
      }
      return this.status(state);
    });
  }
}

const instances = new Map<string, GatewayService>();
export function getGateway(tenantId: string): GatewayService {
  if (!tenantId) throw new Error('Missing tenant');
  let service = instances.get(tenantId);
  if (!service) {
    service = new GatewayService(tenantId);
    instances.set(tenantId, service);
  }
  return service;
}
