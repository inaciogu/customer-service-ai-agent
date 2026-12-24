jest.mock('../src/config/env', () => ({
  __esModule: true,
  default: {
    googleCalendar: {
      clientId: 'client',
      clientSecret: 'secret',
      redirectUrl: 'http://localhost:3000/api/auth/google/callback',
      calendarId: 'primary',
    },
  },
}));
jest.mock('../src/utils/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock('../src/storage', () => ({ readIntegration: jest.fn(), writeIntegration: jest.fn() }));

import crypto from 'crypto';
import { google } from 'googleapis';
import { writeIntegration } from '../src/storage';
import { CalendarService } from '../src/services/calendar.service';

describe('Google Calendar authorization', () => {
  let service: CalendarService;
  let internals: any;

  beforeEach(async () => {
    service = new CalendarService('tenant-a');
    await service.ready;
    internals = service as any;
    internals.auth.setCredentials({});
    jest.spyOn(internals, 'saveTokens').mockImplementation(() => undefined);
    jest.spyOn(internals, 'getVerifiedEmail').mockResolvedValue('owner@example.com');
  });

  it('binds a single-use state and PKCE verifier to the initiating session', async () => {
    const url = new URL(service.getAuthUrl('session-a'));
    const state = url.searchParams.get('state')!;
    expect(url.searchParams.get('prompt')).toBe('select_account consent');
    const exchange = jest
      .spyOn(internals.auth, 'getToken')
      .mockResolvedValue({ tokens: { access_token: 'access', refresh_token: 'refresh' } });
    await expect(service.setCredentials('code', state, 'session-b')).rejects.toThrow();
    expect(exchange).not.toHaveBeenCalled();
    await service.setCredentials('code', state, 'session-a');
    const verifier = (exchange.mock.calls[0][0] as { codeVerifier: string }).codeVerifier;
    expect(crypto.createHash('sha256').update(verifier).digest('base64url')).toBe(
      url.searchParams.get('code_challenge'),
    );
    expect(service.getStatus()).toBe('connected');
    expect(service.getLabel()).toBe('owner@example.com');
    await expect(service.setCredentials('code', state, 'session-a')).rejects.toThrow();
  });

  it('isolates authorization state and credentials for different establishments', async () => {
    const other = new CalendarService('tenant-b');
    await other.ready;
    const state = new URL(service.getAuthUrl('same-session')).searchParams.get('state')!;
    await expect(other.setCredentials('code', state, 'same-session')).rejects.toThrow();
    expect(other.getStatus()).toBe('disconnected');
    expect(other.getLabel()).toBeUndefined();
  });

  it('stores credentials under the establishment ID', async () => {
    const actual = new CalendarService('tenant-c');
    await actual.ready;
    const privateService = actual as any;
    jest.spyOn(privateService, 'getVerifiedEmail').mockResolvedValue('c@example.com');
    jest
      .spyOn(privateService.auth, 'getToken')
      .mockResolvedValue({ tokens: { access_token: 'access', refresh_token: 'refresh' } });
    const state = new URL(actual.getAuthUrl('session')).searchParams.get('state')!;
    await actual.setCredentials('code', state, 'session');
    expect(writeIntegration).toHaveBeenCalledWith(
      'tenant-c',
      'google',
      expect.objectContaining({ email: 'c@example.com' }),
    );
  });

  it('verifies account email with the access token from the current exchange', async () => {
    const another = new CalendarService('tenant-identity');
    await another.ready;
    const privateService = another as any;
    const lookup = jest
      .fn()
      .mockResolvedValue({ data: { email: 'selected@example.com', verified_email: true } });
    const oauth2 = jest.spyOn(google, 'oauth2').mockImplementation(((options: any) => {
      expect(options.auth.credentials.access_token).toBe('new-account-access');
      return { userinfo: { get: lookup } };
    }) as any);
    try {
      jest.spyOn(privateService.auth, 'getToken').mockResolvedValue({
        tokens: { access_token: 'new-account-access', refresh_token: 'refresh' },
      });
      const state = new URL(another.getAuthUrl('session')).searchParams.get('state')!;
      await another.setCredentials('code', state, 'session');
      expect(another.getLabel()).toBe('selected@example.com');
      expect(lookup).toHaveBeenCalled();
    } finally {
      oauth2.mockRestore();
    }
  });

  it('keeps existing credentials if account identity cannot be verified', async () => {
    const state = new URL(service.getAuthUrl('session-a')).searchParams.get('state')!;
    jest
      .spyOn(internals.auth, 'getToken')
      .mockResolvedValue({ tokens: { access_token: 'access', refresh_token: 'refresh' } });
    internals.getVerifiedEmail.mockRejectedValue(new Error('unverified'));
    await expect(service.setCredentials('code', state, 'session-a')).rejects.toThrow();
    expect(internals.saveTokens).not.toHaveBeenCalled();
  });

  it('keeps existing credentials when consent only covers part of the requested access', async () => {
    const state = new URL(service.getAuthUrl('session-a')).searchParams.get('state')!;
    jest.spyOn(internals.auth, 'getToken').mockResolvedValue({
      tokens: {
        refresh_token: 'partial',
        scope: 'https://www.googleapis.com/auth/calendar.freebusy',
      },
    });
    await expect(service.setCredentials('code', state, 'session-a')).rejects.toThrow('permissions');
    expect(internals.saveTokens).not.toHaveBeenCalled();
  });

  it('expires attempts and consumes cancellations', () => {
    const state = new URL(service.getAuthUrl('session-a')).searchParams.get('state')!;
    internals.attempts.get(state).expiresAt = Date.now() - 1;
    expect(() => service.cancelAttempt(state, 'session-a')).toThrow();
    const nextState = new URL(service.getAuthUrl('session-a')).searchParams.get('state')!;
    service.cancelAttempt(nextState, 'session-a');
    expect(() => service.cancelAttempt(nextState, 'session-a')).toThrow();
  });

  it('preserves the refresh token when Google refreshes the access token', async () => {
    internals.auth.setCredentials({
      refresh_token: 'refresh',
      access_token: 'old',
      expiry_date: 1,
    });
    jest.spyOn(internals, 'refreshGoogleTokens').mockResolvedValue({
      credentials: { access_token: 'new', expiry_date: Date.now() + 100000 },
    });
    expect(await service.refreshAccessToken()).toBe(true);
    expect(internals.saveTokens).toHaveBeenCalledWith(
      expect.objectContaining({ access_token: 'new', refresh_token: 'refresh' }),
    );
  });

  it('does not overwrite a newly connected account when an older refresh finishes', async () => {
    internals.auth.setCredentials({
      refresh_token: 'old',
      access_token: 'old-access',
      expiry_date: 1,
    });
    let resolveRefresh: (value: unknown) => void = () => undefined;
    jest.spyOn(internals, 'refreshGoogleTokens').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRefresh = resolve;
        }),
    );
    const refresh = service.refreshAccessToken();
    internals.auth.setCredentials({
      refresh_token: 'new',
      access_token: 'new-access',
      expiry_date: Date.now() + 100000,
    });
    resolveRefresh({ credentials: { access_token: 'stale', refresh_token: 'old' } });
    await expect(refresh).resolves.toBe(true);
    expect(internals.auth.credentials.refresh_token).toBe('new');
    expect(internals.saveTokens).not.toHaveBeenCalled();
  });

  it('serializes a delayed refresh write with a new account connection', async () => {
    internals.auth.setCredentials({
      refresh_token: 'old',
      access_token: 'old-access',
      expiry_date: 1,
    });
    jest
      .spyOn(internals, 'refreshGoogleTokens')
      .mockResolvedValue({ credentials: { access_token: 'renewed' } });
    let release!: () => void;
    internals.saveTokens.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const refresh = service.refreshAccessToken();
    while (!release) await Promise.resolve();

    const state = new URL(service.getAuthUrl('session')).searchParams.get('state')!;
    jest.spyOn(internals.auth, 'getToken').mockResolvedValue({
      tokens: { refresh_token: 'new', access_token: 'new-access' },
    });
    const reconnect = service.setCredentials('code', state, 'session');
    release();
    await Promise.all([refresh, reconnect]);
    expect(internals.auth.credentials.refresh_token).toBe('new');
    expect(internals.saveTokens).toHaveBeenLastCalledWith(
      expect.objectContaining({ refresh_token: 'new' }),
      'owner@example.com',
    );
  });

  it('reports revoked credentials when Google rejects the refresh token', async () => {
    internals.auth.setCredentials({ refresh_token: 'refresh' });
    jest
      .spyOn(internals, 'refreshGoogleTokens')
      .mockRejectedValue({ response: { data: { error: 'invalid_grant' } } });
    expect(await service.refreshAccessToken()).toBe(false);
    expect(service.getStatus()).toBe('revoked');
  });
});
