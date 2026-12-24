import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, setActiveEstablishment } from '../src/api';

const browser = new EventTarget();
vi.stubGlobal('window', browser);

afterEach(() => {
  setActiveEstablishment(undefined);
  vi.unstubAllGlobals();
  vi.stubGlobal('window', browser);
});

describe('account-scoped API requests', () => {
  it('binds reads and writes to the active establishment and removes the identifier on logout', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 204 });
    vi.stubGlobal('fetch', fetchMock);
    setActiveEstablishment('first-establishment');
    await api('/api/integrations/google');
    await api('/api/documents', { title: 'A', content: 'B' });
    expect(fetchMock.mock.calls[0][1].headers['X-Establishment-Id']).toBe('first-establishment');
    expect(fetchMock.mock.calls[1][1].headers['X-Establishment-Id']).toBe('first-establishment');
    setActiveEstablishment(undefined);
    await api('/api/session', {}, 'DELETE');
    expect(fetchMock.mock.calls[2][1].headers['X-Establishment-Id']).toBeUndefined();
  });

  it('signals an account change without treating failed login as an expired session', async () => {
    const changed = vi.fn();
    const expired = vi.fn();
    browser.addEventListener('account-changed', changed);
    browser.addEventListener('session-expired', expired);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 401 })
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
        headers: new Headers({ 'X-Account-Changed': 'true' }),
      });
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      api('/api/session', { email: 'a@b.com', password: 'incorrect' }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(expired).not.toHaveBeenCalled();
    setActiveEstablishment('first-establishment');
    await expect(api('/api/documents')).rejects.toBeInstanceOf(ApiError);
    expect(changed).toHaveBeenCalledTimes(1);
    browser.removeEventListener('account-changed', changed);
    browser.removeEventListener('session-expired', expired);
  });

  it('ignores a late authorization failure from the previous account', async () => {
    let respond!: (response: { ok: boolean; status: number }) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise((resolve) => {
            respond = resolve;
          }),
      ),
    );
    const expired = vi.fn();
    browser.addEventListener('session-expired', expired);
    setActiveEstablishment('first');
    const pending = api('/api/documents');
    setActiveEstablishment('second');
    respond({ ok: false, status: 401 });
    await expect(pending).rejects.toBeInstanceOf(ApiError);
    expect(expired).not.toHaveBeenCalled();
    browser.removeEventListener('session-expired', expired);
  });
});
