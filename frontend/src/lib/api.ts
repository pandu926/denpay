export interface PublicConfig {
  brand: string;
  swap_verification: boolean;
  tagline: string;
  app_url: string;
  vibed_mode: string;
  vibed_livemode: boolean;
  vibed_terminal_base_url: string;
  vibed_terminal_key: string;
  vibed_hosted_terminal_url: string;
  telegram_bot_username: string;
  denpay_token_mint: string;
  webhook_secret_configured: boolean;
  card_issuance_paused: boolean;
}

export interface TelemetryEvent {
  id: string;
  category: string;
  title: string;
  detail: string;
  status: 'ok' | 'warn' | 'alert' | string;
  latency_ms?: number | null;
  verified?: boolean | null;
  timestamp: string;
}

const DEMO_STORAGE_KEY = 'denpay_demo_session_id';

export function getOrCreateDemoId(): string {
  let id = localStorage.getItem(DEMO_STORAGE_KEY);
  if (!id || id.length < 8) {
    const arr = new Uint8Array(8);
    crypto.getRandomValues(arr);
    id = Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(DEMO_STORAGE_KEY, id);
  }
  return id;
}

export async function apiRequest<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const demoId = getOrCreateDemoId();
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('x-denpay-demo-id', demoId);

  const res = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }

  if (!res.ok) {
    const msg = json?.error?.message || json?.message || `Request failed (${res.status})`;
    const err = new Error(msg) as Error & { code?: string; status?: number };
    err.code = json?.error?.code;
    err.status = res.status;
    throw err;
  }

  return json as T;
}

// A submitted swap may need several slots to finalize. Retry reads, never signing.
export async function verifyFinalized(path: string, body: unknown) {
  for (let i = 0; ; i++) {
    try {
      return await apiRequest(path, { method: 'POST', body: JSON.stringify(body) });
    } catch (e: any) {
      if (i >= 8 || e.status !== 409 || !e.message.includes('finality')) throw e;
      await new Promise((resolve) => setTimeout(resolve, 2500));
    }
  }
}
