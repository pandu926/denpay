import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createChart, ColorType } from 'lightweight-charts';
import {
  AlertTriangle,
  ArrowDownUp,
  CheckCircle2,
  ExternalLink,
  Search,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import {
  TerminalCandle,
  TerminalConfig,
  TerminalHolder,
  TerminalQuoteResponse,
  TerminalToken,
  TerminalTrade,
  VibedTerminalClient,
} from '../lib/vibedTerminal';
import { PaperOrder } from './PaperOrder';
import { apiRequest } from '../lib/api';
const market = {
  getTokens: () => apiRequest('/api/market/tokens'),
  searchTokens: (q: string) => apiRequest('/api/market/search?q=' + encodeURIComponent(q)),
  getToken: (mint: string) => apiRequest('/api/market/tokens/' + mint),
  getCandles: (mint: string, tf: string) =>
    apiRequest('/api/market/tokens/' + mint + '/candles?tf=' + tf),
  getTrades: (mint: string) => apiRequest('/api/market/tokens/' + mint + '/trades'),
  getHolders: (mint: string) => apiRequest('/api/market/tokens/' + mint + '/holders'),
};

interface TerminalViewProps {
  signedIn: boolean;
  verification: boolean;
  sandbox: boolean;
  client: VibedTerminalClient | null;
  terminalConfig: TerminalConfig | null;
  solanaWallet: string | null;
  solanaProvider: any;
  onRequireWallet: () => void;
  onHarvestCreated: (payment: any) => void;
}

type ListTab = 'trending' | 'new' | 'stocks';
type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1D';

const fmtUsd = (n?: number) => {
  if (n === undefined || n === null || Number.isNaN(n) || n <= 0) return '—';
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
};

const fmtPrice = (p?: number) => {
  if (p === undefined || p === null || Number.isNaN(p) || p <= 0) return '—';
  if (p < 0.0001) return `$${p.toFixed(8)}`;
  if (p < 1) return `$${p.toFixed(5)}`;
  return `$${p.toLocaleString(undefined, { maximumFractionDigits: 4 })}`;
};

const MiniSparkline: React.FC<{ data?: number[]; positive: boolean }> = ({ data, positive }) => {
  if (!data || data.length < 2) return null;
  const pts = data;
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 1;
  const poly = pts
    .map((v, i) => {
      const x = (i / (pts.length - 1)) * 44;
      const y = 15 - ((v - min) / span) * 13;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg viewBox="0 0 44 16" className="h-4 w-11 shrink-0">
      <polyline
        fill="none"
        stroke={positive ? '#22d39a' : '#fb7185'}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={poly}
      />
    </svg>
  );
};

export const TerminalView: React.FC<Partial<TerminalViewProps>> = () => {
  const client = market;
  const [source, setSource] = useState('Vibed');
  const [refresh, reload] = useState(0);
  const accent = '#c3f56a';
  const [tokens, setTokens] = useState<TerminalToken[]>([]);
  const [listTab, setListTab] = useState<ListTab>('trending');
  const [searchQ, setSearchQ] = useState('');
  const [searchResults, setSearchResults] = useState<TerminalToken[] | null>(null);
  const [loadingTokens, setLoadingTokens] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedMint, setSelectedMint] = useState<string>(
    'So11111111111111111111111111111111111111112',
  );
  const [tokenDetail, setTokenDetail] = useState<TerminalToken | null>(null);
  const [tf, setTf] = useState<Timeframe>('1h');
  const [candles, setCandles] = useState<TerminalCandle[]>([]);
  const [trades, setTrades] = useState<TerminalTrade[]>([]);
  const [holders, setHolders] = useState<TerminalHolder[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [forensicTab, setForensicTab] = useState<'trades' | 'holders'>('trades');

  const [probes, setProbes] = useState<{ usd: number; tokensOut: number; route: string }[]>([]);
  const chartContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!client) return;
    let alive = true;
    setLoadingTokens(true);
    setError(null);
    client
      .getTokens()
      .then((res) => {
        if (!alive) return;
        // Keep tokens with valid live price first so the list never renders broken "—" prices
        const valid = (res.tokens || []).filter(
          (t: TerminalToken) => typeof t.price === 'number' && t.price > 0,
        );
        const list = valid.length > 0 ? valid : res.tokens || [];
        setTokens(list);
      })
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoadingTokens(false));
    return () => {
      alive = false;
    };
  }, [client, refresh]);

  useEffect(() => {
    if (!client) return;
    const q = searchQ.trim();
    if (q.length < 2) {
      setSearchResults(null);
      return;
    }
    const timer = setTimeout(() => {
      client
        .searchTokens(q)
        .then((res) => setSearchResults(res.tokens || []))
        .catch((e) => setError(e.message));
    }, 300);
    return () => clearTimeout(timer);
  }, [client, searchQ]);

  useEffect(() => {
    if (!client || !selectedMint) return;
    let alive = true;
    setLoadingDetail(true);

    setProbes([]);

    setCandles([]);
    setTokenDetail(null);
    setHolders([]);
    setTrades([]);
    Promise.all([
      client.getToken(selectedMint).catch(() => null),
      client
        .getCandles(selectedMint, tf)
        .then((r) => {
          if (alive) setSource(r.source || 'Vibed');
          return r.candles || [];
        })
        .catch(() => []),
      client.getTrades(selectedMint).catch(() => ({ trades: [] })),
      client.getHolders(selectedMint).catch(() => ({ holders: [] })),
    ])
      .then(([tok, cdl, trd, hld]) => {
        if (!alive) return;
        const fallback = tokens.find((t) => t.mint === selectedMint) || null;
        setTokenDetail(tok ? { ...fallback, ...tok } : fallback);
        setCandles(cdl);
        setTrades((trd.trades || []).slice(0, 20));
        setHolders((hld.holders || []).slice(0, 12));
      })
      .finally(() => alive && setLoadingDetail(false));

    return () => {
      alive = false;
    };
  }, [client, selectedMint, tf, refresh]);

  useEffect(() => {
    const el = chartContainerRef.current;
    if (!el) return;
    el.innerHTML = '';
    if (candles.length === 0) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#191a1d' },
        textColor: '#8e929b',
      },
      grid: {
        vertLines: { color: 'rgba(255,255,255,0.04)' },
        horzLines: { color: 'rgba(255,255,255,0.04)' },
      },
      width: el.clientWidth,
      height: 320,
      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        borderColor: 'rgba(255,255,255,0.08)',
      },
      rightPriceScale: {
        borderColor: 'rgba(255,255,255,0.08)',
      },
    });

    const series = chart.addCandlestickSeries({
      upColor: accent,
      downColor: '#fb7185',
      borderVisible: false,
      wickUpColor: accent,
      wickDownColor: '#fb7185',
    });

    const seen = new Set<number>();
    const formatted = candles
      .filter((c) => {
        if (!c.t || seen.has(c.t)) return false;
        seen.add(c.t);
        return true;
      })
      .sort((a, b) => a.t - b.t)
      .map((c) => ({
        time: (c.t > 1e12 ? Math.floor(c.t / 1000) : c.t) as any,
        open: c.o,
        high: c.h,
        low: c.l,
        close: c.c,
      }));

    if (formatted.length > 0) {
      series.setData(formatted);
      chart.timeScale().fitContent();
    }

    const onResize = () => {
      if (chartContainerRef.current) {
        chart.applyOptions({ width: chartContainerRef.current.clientWidth });
      }
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      chart.remove();
    };
  }, [candles, accent]);

  const visibleTokens = useMemo(() => {
    if (searchResults !== null) return searchResults;
    if (listTab === 'stocks') return tokens.filter((t) => t.stock);
    if (listTab === 'new') {
      return [...tokens].sort((a, b) => {
        const da = new Date(a.listedAt || a.createdAt || 0).getTime();
        const db = new Date(b.listedAt || b.createdAt || 0).getTime();
        return db - da;
      });
    }
    return [...tokens].sort((a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0));
  }, [tokens, listTab, searchResults]);

  const top10Pct = useMemo(
    () => holders.slice(0, 10).reduce((s, h) => s + (h.pct || 0), 0),
    [holders],
  );

  const runLiquidityProbe = () =>
    setProbes(
      [10, 100, 1000].map((usd) => ({
        usd,
        tokensOut: tokenDetail?.price ? (usd * 0.993) / tokenDetail.price : 0,
        route: 'Paper estimate',
      })),
    );
  return (
    <div className="space-y-4">
      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          <AlertTriangle className="size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Mobile Quick Token Strip (so chart appears immediately without scrolling past 30 rows!) */}
      <div className="flex gap-1.5 overflow-x-auto pb-1 xl:hidden empty:hidden">
        {visibleTokens.slice(0, 10).map((t) => (
          <button
            key={t.mint}
            onClick={() => setSelectedMint(t.mint)}
            className={`shrink-0 rounded-lg border px-3 py-1.5 font-mono text-xs transition ${
              t.mint === selectedMint
                ? 'border-white/25 bg-white/10 text-white'
                : 'border-white/[0.08] bg-[#0a0b0e] text-[#8e929b]'
            }`}
          >
            <span className="font-semibold text-white">{t.symbol}</span>{' '}
            <span className={(t.change24h ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
              {fmtPrice(t.price)}
            </span>
          </button>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-12">
        {/* CHART & FORENSICS (Order 1 on mobile, Col 2 on desktop) */}
        <div className="min-w-0 space-y-4 xl:order-2 xl:col-span-6">
          <div className="surface-panel rounded-xl p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-[#8e929b]">
                    {tokenDetail?.symbol || '—'} / USDC
                  </span>
                  <button className="textlink" onClick={() => reload((v) => v + 1)}>
                    Refresh
                  </button>
                </div>
                <div className="mt-1 flex items-baseline gap-2.5 font-mono">
                  <span className="text-2xl font-semibold text-white">
                    {fmtPrice(tokenDetail?.price)}
                  </span>
                  <span
                    className={`text-xs font-medium ${
                      (tokenDetail?.change24h ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {tokenDetail?.change24h != null
                      ? (tokenDetail.change24h >= 0 ? '+' : '') +
                        tokenDetail.change24h.toFixed(2) +
                        '%'
                      : '—'}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap gap-4 font-mono text-xs">
                <div>
                  <div className="text-[10px] text-[#5c606a]">Market cap</div>
                  <div className="text-white">{fmtUsd(tokenDetail?.mcap)}</div>
                </div>
                <div>
                  <div className="text-[10px] text-[#5c606a]">24h volume</div>
                  <div className="text-white">{fmtUsd(tokenDetail?.volume24h)}</div>
                </div>
                <div>
                  <div className="text-[10px] text-[#5c606a]">Holders</div>
                  <div className="text-white">{tokenDetail?.holders?.toLocaleString() ?? '—'}</div>
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
              <div className="flex gap-1">
                {(['1m', '5m', '15m', '1h', '4h', '1D'] as Timeframe[]).map((t) => (
                  <button
                    key={t}
                    onClick={() => setTf(t)}
                    className={`rounded-md px-2 py-1 font-mono text-[11px] font-medium ${
                      tf === t ? 'bg-white/12 text-white' : 'text-[#737882] hover:text-white'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <button
                onClick={runLiquidityProbe}
                className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] px-2.5 py-1 text-[11px] text-[#a1a6b0] hover:border-white/20 hover:text-white"
              >
                <TrendingUp className="size-3" />
                Compare sizes
              </button>
            </div>

            <div className="mt-3 min-h-[320px] w-full overflow-hidden rounded-lg border border-white/[0.06] bg-[#08090c]">
              {(loadingDetail || loadingTokens) && candles.length === 0 ? (
                <div className="flex h-[320px] items-center justify-center text-xs text-[#737882]">
                  Loading prices…
                </div>
              ) : candles.length === 0 ? (
                <div className="flex h-[320px] items-center justify-center text-xs text-[#737882]">
                  Price history unavailable.
                </div>
              ) : (
                <div ref={chartContainerRef} className="w-full" />
              )}
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-white/[0.02] px-3 py-2 text-[11px]">
              <div className="flex items-center gap-1.5 text-[#c4c9d2]">
                <ShieldCheck className="size-3.5 text-emerald-400" />
                {tokenDetail?.mintRevoked ? 'Mint revoked' : 'Token'} · Top 10 holders{' '}
                <b className="text-white">{holders.length ? top10Pct.toFixed(1) + '%' : '—'}</b>
              </div>
              <span className="font-mono text-[10px] text-[#737882]">Chart · {source}</span>
            </div>

            {probes.length > 0 && (
              <div className="mt-3 grid grid-cols-3 gap-2 font-mono text-[11px]">
                {probes.map((p) => (
                  <div
                    key={p.usd}
                    className="rounded-lg border border-white/[0.07] bg-[#050507] p-2.5"
                  >
                    <div className="text-[#737882]">${p.usd} Buy</div>
                    <div className="mt-0.5 truncate font-semibold text-white">
                      {p.tokensOut > 0
                        ? p.tokensOut.toLocaleString(undefined, { maximumFractionDigits: 2 })
                        : '—'}
                    </div>
                    <div className="truncate text-[10px] text-emerald-400">{p.route}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="surface-panel rounded-xl p-4">
            <div className="flex gap-2 border-b border-white/[0.06] pb-2.5">
              <button
                onClick={() => setForensicTab('trades')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                  forensicTab === 'trades' ? 'bg-white/10 text-white' : 'text-[#737882]'
                }`}
              >
                Latest Trades ({trades.length})
              </button>
              <button
                onClick={() => setForensicTab('holders')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                  forensicTab === 'holders' ? 'bg-white/10 text-white' : 'text-[#737882]'
                }`}
              >
                Top Holders ({holders.length})
              </button>
            </div>
            <div className="mt-3 max-h-[160px] space-y-1.5 overflow-y-auto font-mono text-[11px]">
              {forensicTab === 'trades' ? (
                trades.length === 0 ? (
                  <div className="text-[#5c606a]">No recent trades available.</div>
                ) : (
                  trades.slice(0, 12).map((tr, idx) => (
                    <div key={tr.id || idx} className="flex items-center justify-between gap-2">
                      <span className={tr.side === 'buy' ? 'text-emerald-400' : 'text-rose-400'}>
                        {tr.side.toUpperCase()}
                      </span>
                      <span className="text-white">${(tr.usd ?? 0).toFixed(2)}</span>
                      <span className="text-[#8e929b]">{fmtPrice(tr.price)}</span>
                      <a
                        href={`https://solscan.io/tx/${tr.tx}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[#737882] hover:text-white"
                      >
                        tx ↗
                      </a>
                    </div>
                  ))
                )
              ) : holders.length === 0 ? (
                <div className="text-[#5c606a]">No holder distribution returned.</div>
              ) : (
                holders.slice(0, 10).map((h, i) => (
                  <div key={h.wallet + i} className="flex items-center justify-between">
                    <span className="text-[#8e929b]">
                      #{i + 1} {h.wallet.slice(0, 6)}…{h.wallet.slice(-4)}
                    </span>
                    <span className="text-white">{(h.pct ?? 0).toFixed(2)}%</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* SWAP & AUTO-HARVEST PANEL (Order 2 on mobile, Col 3 on desktop) */}
        <div className="surface-panel min-w-0 rounded-xl p-4 sm:p-5 xl:order-3 xl:col-span-3">
          <PaperOrder key={selectedMint} token={tokenDetail} />
        </div>

        {/* TOKEN LIST (Order 3 on mobile, Col 1 on desktop) */}
        <div className="surface-panel flex min-w-0 flex-col rounded-xl xl:order-1 xl:col-span-3">
          <div className="border-b border-white/[0.06] p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 size-3.5 text-[#5c606a]" />
              <input
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Search symbol or mint..."
                className="w-full min-w-0 rounded-lg border border-white/[0.08] bg-[#050507] py-1.5 pl-8 pr-3 text-xs text-white placeholder-[#5c606a] focus:border-white/25 focus:outline-none"
              />
            </div>
            <div className="mt-2 grid grid-cols-3 gap-1 rounded-lg bg-[#050507] p-0.5">
              {(
                [
                  ['trending', 'Trending'],
                  ['new', 'New'],
                  ['stocks', 'Stocks'],
                ] as [ListTab, string][]
              ).map(([k, lbl]) => {
                const active = listTab === k && searchResults === null;
                return (
                  <button
                    key={k}
                    onClick={() => {
                      setListTab(k);
                      setSearchQ('');
                      setSearchResults(null);
                    }}
                    className={`rounded-md py-1 text-[11px] font-medium ${
                      active ? 'bg-white/12 text-white' : 'text-[#737882] hover:text-white'
                    }`}
                  >
                    {lbl}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="max-h-[420px] divide-y divide-white/[0.05] overflow-y-auto xl:max-h-[600px]">
            {loadingTokens ? (
              <div className="p-6 text-center text-xs text-[#737882]">Loading markets...</div>
            ) : (
              visibleTokens.slice(0, 50).map((t) => {
                const selected = t.mint === selectedMint;
                const ch = t.change24h ?? 0;
                return (
                  <button
                    key={t.mint}
                    onClick={() => setSelectedMint(t.mint)}
                    className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition ${
                      selected ? 'bg-white/[0.06]' : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {t.logo ? (
                        <img
                          src={t.logo}
                          alt={t.symbol}
                          className="size-6 shrink-0 rounded-full bg-white/10 object-cover"
                        />
                      ) : (
                        <div className="flex size-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-[10px] font-semibold">
                          {t.symbol?.slice(0, 2)}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1">
                          <span className="truncate text-xs font-semibold text-white">
                            {t.symbol}
                          </span>
                          {t.stock && (
                            <span className="rounded bg-white/10 px-1 text-[9px] text-[#a1a6b0]">
                              STK
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[10px] text-[#5c606a]">{t.name}</div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <MiniSparkline data={t.spark} positive={ch >= 0} />
                      <div className="text-right font-mono">
                        <div className="text-[11px] font-medium text-white">
                          {fmtPrice(t.price)}
                        </div>
                        <div
                          className={`text-[10px] ${ch >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}
                        >
                          {ch >= 0 ? '+' : ''}
                          {ch.toFixed(1)}%
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
