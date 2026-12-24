type MetaSdk = {
  init(options: { appId: string; version: string }): void;
  login(
    callback: (response?: { authResponse?: { code?: string } }) => void,
    options: {
      config_id: string;
      response_type: 'code';
      override_default_response_type: true;
      extras: {
        version: 'v4';
        sessionInfoVersion: '3';
        featureType: 'whatsapp_business_app_onboarding';
      };
    },
  ): void;
};

type MetaWindow = Window & { FB?: MetaSdk; fbAsyncInit?: () => void };
export type SignupAssets = { phoneNumberId: string; messagingAccountIds: string[] };

type SignupResult =
  | ({ status: 'completed'; code: string } & SignupAssets)
  | { status: 'cancelled' | 'failed' | 'wrong_account' };

let ready: Promise<MetaSdk> | undefined;

export function loadMetaSdk(appId: string, version: string) {
  ready ??= new Promise<MetaSdk>((resolve, reject) => {
    const browser = window as MetaWindow;
    const script = document.createElement('script');
    script.src = 'https://connect.facebook.net/pt_BR/sdk.js';
    script.async = true;
    script.crossOrigin = 'anonymous';

    const cleanup = () => {
      window.clearTimeout(timeout);
      if (browser.fbAsyncInit === initialize) delete browser.fbAsyncInit;
      script.onerror = null;
    };
    const fail = () => {
      cleanup();
      script.remove();
      reject(new Error('O carregamento da Meta falhou.'));
    };
    function initialize() {
      const sdk = browser.FB;
      if (!sdk) {
        fail();
        return;
      }
      try {
        sdk.init({ appId, version });
        cleanup();
        resolve(sdk);
      } catch {
        fail();
      }
    }

    // The loader exposes a stub before the SDK bundle can open a popup.
    const timeout = window.setTimeout(fail, 12_000);
    browser.fbAsyncInit = initialize;
    script.onerror = fail;
    document.head.append(script);
  }).catch((error: unknown) => {
    ready = undefined;
    throw error;
  });
  return ready;
}

const metaOrigins = new Set(['https://www.facebook.com', 'https://web.facebook.com']);
const isMetaId = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{1,32}$/.test(value);

export function launchEmbeddedSignup(sdk: MetaSdk, configId: string, signal: AbortSignal) {
  return new Promise<SignupResult>((resolve) => {
    if (signal.aborted) {
      resolve({ status: 'cancelled' });
      return;
    }

    let active = true;
    let code: string | undefined;
    let assets: SignupAssets | undefined;
    let gracePeriod: number | undefined;
    const finish = (result: SignupResult) => {
      if (!active) return;
      active = false;
      window.clearTimeout(timeout);
      window.clearTimeout(gracePeriod);
      window.removeEventListener('message', onMessage);
      signal.removeEventListener('abort', cancel);
      resolve(result);
    };
    const cancel = () => finish({ status: 'cancelled' });
    const fail = () => finish({ status: 'failed' });
    const reconcile = () => {
      if (code && assets) {
        finish({ status: 'completed', code, ...assets });
        return;
      }
      window.clearTimeout(gracePeriod);
      gracePeriod = window.setTimeout(fail, 10_000);
    };

    function onMessage(message: MessageEvent) {
      if (!metaOrigins.has(message.origin) || typeof message.data !== 'string') return;
      let payload;
      try {
        payload = JSON.parse(message.data);
      } catch {
        return;
      }
      if (payload?.type !== 'WA_EMBEDDED_SIGNUP') return;
      if (payload.event === 'CANCEL') return cancel();
      if (payload.event === 'ERROR') return fail();
      if (
        payload.event === 'FINISH' ||
        payload.event === 'FINISH_ONLY_WABA' ||
        payload.event === 'FINISH_GRANT_ONLY_API_ACCESS'
      ) {
        return finish({ status: 'wrong_account' });
      }
      if (payload.event !== 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING') return;
      const data = payload.data;
      if (
        data?.is_on_biz_app !== true ||
        !isMetaId(data?.phone_number_id) ||
        !Array.isArray(data?.messaging_account_ids) ||
        !data.messaging_account_ids.length ||
        !data.messaging_account_ids.every(isMetaId)
      )
        return fail();
      assets = {
        phoneNumberId: data.phone_number_id,
        messagingAccountIds: data.messaging_account_ids,
      };
      reconcile();
    }

    const timeout = window.setTimeout(fail, 10 * 60_000);
    window.addEventListener('message', onMessage);
    signal.addEventListener('abort', cancel, { once: true });
    try {
      sdk.login(
        (response) => {
          if (!active) return;
          if (!response?.authResponse?.code) {
            // Meta can deliver the cancellation or error event separately.
            window.clearTimeout(gracePeriod);
            gracePeriod = window.setTimeout(assets ? fail : cancel, 2000);
            return;
          }
          code = response.authResponse.code;
          reconcile();
        },
        {
          config_id: configId,
          response_type: 'code',
          override_default_response_type: true,
          extras: {
            version: 'v4',
            sessionInfoVersion: '3',
            featureType: 'whatsapp_business_app_onboarding',
          },
        },
      );
    } catch {
      fail();
    }
  });
}
