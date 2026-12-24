import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { launchEmbeddedSignup, loadMetaSdk } from '../src/embedded-signup';

const finish = {
  type: 'WA_EMBEDDED_SIGNUP',
  event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
  data: {
    is_on_biz_app: true,
    phone_number_id: '123',
    messaging_account_ids: ['456'],
  },
};

describe('WhatsApp Embedded Signup', () => {
  let browser: EventTarget;

  beforeEach(() => {
    browser = new EventTarget();
    vi.stubGlobal('window', Object.assign(browser, { setTimeout, clearTimeout }));
  });

  afterEach(() => vi.unstubAllGlobals());

  function send(payload: object, origin = 'https://www.facebook.com') {
    browser.dispatchEvent(
      new MessageEvent('message', {
        origin,
        data: JSON.stringify(payload),
      }),
    );
  }

  function start() {
    const sdk = { init: vi.fn(), login: vi.fn() };
    const controller = new AbortController();
    const result = launchEmbeddedSignup(sdk, 'config', controller.signal);
    const callback = sdk.login.mock.calls[0][0];
    return {
      result,
      sdk,
      controller,
      authorize: () => callback({ authResponse: { code: 'code' } }),
    };
  }

  it.each(['code first', 'assets first'])('joins the two Meta callbacks with %s', async (order) => {
    const { authorize, result, sdk } = start();
    if (order === 'code first') {
      authorize();
      send(finish);
    } else {
      send(finish);
      authorize();
    }
    expect(sdk.login).toHaveBeenCalledWith(expect.any(Function), {
      config_id: 'config',
      response_type: 'code',
      override_default_response_type: true,
      extras: {
        version: 'v4',
        sessionInfoVersion: '3',
        featureType: 'whatsapp_business_app_onboarding',
      },
    });
    await expect(result).resolves.toEqual({
      status: 'completed',
      code: 'code',
      phoneNumberId: '123',
      messagingAccountIds: ['456'],
    });
  });

  it('ignores lookalike origins and handles a valid Meta cancellation', async () => {
    const { authorize, result } = start();
    authorize();
    send(finish, 'https://examplefacebook.com');
    send({ type: 'WA_EMBEDDED_SIGNUP', event: 'CANCEL' });
    await expect(result).resolves.toEqual({ status: 'cancelled' });
  });

  it('rejects the Cloud API-only flow', async () => {
    const { result } = start();
    send({ ...finish, event: 'FINISH' });
    await expect(result).resolves.toEqual({ status: 'wrong_account' });
  });

  it('waits for fbAsyncInit even when the loader exposes an FB stub', async () => {
    const stub = { init: vi.fn(), login: vi.fn() };
    const sdk = { init: vi.fn(), login: vi.fn() };
    const browserWithSdk = Object.assign(browser, {
      FB: stub,
    }) as EventTarget & { FB: typeof sdk; fbAsyncInit?: () => void };
    const script = { remove: vi.fn(), onload: undefined as (() => void) | undefined };
    const append = vi.fn();
    vi.stubGlobal('document', { createElement: () => script, head: { append } });

    const resolved = vi.fn();
    const ready = loadMetaSdk('app', 'v27.0').then(resolved);
    await Promise.resolve();
    expect(append).toHaveBeenCalledWith(script);
    script.onload?.();
    await Promise.resolve();
    expect(stub.init).not.toHaveBeenCalled();
    expect(resolved).not.toHaveBeenCalled();

    browserWithSdk.FB = sdk;
    expect(browserWithSdk.fbAsyncInit).toBeTypeOf('function');
    browserWithSdk.fbAsyncInit?.();
    await ready;
    expect(sdk.init).toHaveBeenCalledWith({ appId: 'app', version: 'v27.0' });
    expect(resolved).toHaveBeenCalledWith(sdk);
  });

  it('releases a cancelled attempt and ignores later callbacks', async () => {
    const { controller, authorize, result } = start();
    controller.abort();
    authorize();
    send(finish);
    await expect(result).resolves.toEqual({ status: 'cancelled' });
  });
});
