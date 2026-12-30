export interface TerminalConfig {
  name: string;
  logo_url: string | null;
  accent_color: string;
  fee_percent: number;
  show_powered_by: boolean;
  hosted_url: string;
}

export interface TerminalToken {
  mint: string;
  symbol: string;
  name: string;
  logo?: string | null;
  decimals?: number;
  price: number;
  change24h?: number;
  mcap?: number;
  liquidity?: number;
  volume24h?: number;
  holders?: number;
  trendingRank?: number | null;
  stock?: boolean;
  listedAt?: string | null;
  createdAt?: string | null;
  mintRevoked?: boolean;
  freezeRevoked?: boolean;
  spark?: number[];
}

export interface TerminalCandle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface TerminalTrade {
  id: string;
  side: 'buy' | 'sell' | string;
  usd: number;
  amount: number;
  price: number;
  wallet: string;
  tx: string;
  at: string;
}

export interface TerminalHolder {
  wallet: string;
  amount: number;
  pct: number;
}

export interface TerminalQuoteResponse {
  quote: {
    amountIn: string;
    amountOut: string;
    minAmountOut: string;
    feeOut: string;
    partnerFee: string;
    route?: string[];
  };
}

export interface TerminalBuildResponse {
  transaction: string;
  fingerprint: string;
  quote: {
    amountOut: string;
    minAmountOut?: string;
    feeOut?: string;
    partnerFee?: string;
  };
}

export interface TerminalSubmitResponse {
  signature: string;
  recorded: boolean;
}

const DEFAULT_BASE = 'https://vibed.cards/api/v1/terminal';

export class VibedTerminalClient {
  private baseUrl: string;
  private publishableKey: string;

  constructor(publishableKey: string, baseUrl = DEFAULT_BASE) {
    this.publishableKey = publishableKey;
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  private async req<T>(path: string, init: RequestInit = {}): Promise<T> {
    if (!this.publishableKey) {
      throw new Error('Vibed Terminal publishable key is not configured.');
    }
    const headers = new Headers(init.headers || {});
    headers.set('x-vibed-key', this.publishableKey);
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg =
        data?.error?.message ||
        data?.message ||
        `Terminal API error (${res.status})`;
      throw new Error(msg);
    }
    return data as T;
  }

  getConfig() {
    return this.req<TerminalConfig>('/config');
  }

  getTokens() {
    return this.req<{ tokens: TerminalToken[] }>('/tokens');
  }

  searchTokens(q: string) {
    return this.req<{ tokens: TerminalToken[] }>(
      `/search?q=${encodeURIComponent(q)}`
    );
  }

  getToken(mint: string) {
    return this.req<TerminalToken>(`/tokens/${encodeURIComponent(mint)}`);
  }

  getCandles(mint: string, tf: '1m' | '5m' | '15m' | '1h' | '4h' | '1D' = '5m') {
    return this.req<{ candles: TerminalCandle[] }>(
      `/tokens/${encodeURIComponent(mint)}/candles?tf=${tf}`
    );
  }

  getTrades(mint: string) {
    return this.req<{ trades: TerminalTrade[] }>(
      `/tokens/${encodeURIComponent(mint)}/trades`
    );
  }

  getHolders(mint: string) {
    return this.req<{ holders: TerminalHolder[] }>(
      `/tokens/${encodeURIComponent(mint)}/holders`
    );
  }

  quoteBuy(wallet: string, mint: string, usd: number) {
    return this.req<TerminalQuoteResponse>('/quote', {
      method: 'POST',
      body: JSON.stringify({ wallet, mint, side: 'buy', usd }),
    });
  }

  quoteSell(wallet: string, mint: string, amountBaseUnits: string) {
    return this.req<TerminalQuoteResponse>('/quote', {
      method: 'POST',
      body: JSON.stringify({ wallet, mint, side: 'sell', amount: amountBaseUnits }),
    });
  }

  buildTrade(body: {
    wallet: string;
    mint: string;
    side: 'buy' | 'sell';
    usd?: number;
    amount?: string;
  }) {
    return this.req<TerminalBuildResponse>('/build', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  submitTrade(body: {
    wallet: string;
    mint: string;
    signed_transaction: string;
    fingerprint: string;
  }) {
    return this.req<TerminalSubmitResponse>('/submit', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }
}
