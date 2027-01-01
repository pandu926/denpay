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
import { signBase64SolanaTx } from '../lib/wallets';
import { apiRequest, verifyFinalized } from '../lib/api';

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

export const TerminalView: React.FC<TerminalViewProps> = ({
  signedIn,
  verification,
  sandbox,
  client,
  terminalConfig,
  solanaWallet,
  solanaProvider,
  onRequireWallet,
  onHarvestCreated,
}) => {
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

  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [usdInput, setUsdInput] = useState('100');
  const [tokenSellInput, setTokenSellInput] = useState('');
  const [quote, setQuote] = useState<TerminalQuoteResponse['quote'] | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [tradeErr, setTradeErr] = useState<string | null>(null);
  const [txSignature, setTxSignature] = useState<string | null>(null);

  useEffect(() => {
    setHarvestEnabled(false);
    setHarvestResult(null);
    setTokenSellInput('');
  }, [selectedMint]);
  const [harvestEnabled, setHarvestEnabled] = useState(false);
  const [harvestPct, setHarvestPct] = useState(35);
  const [harvesting, setHarvesting] = useState(false);
  const [harvestResult, setHarvestResult] = useState<any>(null);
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
        const valid = (res.tokens || []).filter((t) => typeof t.price === 'number' && t.price > 0);
        const list = valid.length > 0 ? valid : res.tokens || [];
        setTokens(list);
      })
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoadingTokens(false));
    return () => {
      alive = false;
    };
  }, [client]);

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
    setQuote(null);
    setTxSignature(null);
    setTradeErr(null);
    setProbes([]);

    setCandles([]);
    setTokenDetail(null);
    setHolders([]);
    setTrades([]);
    Promise.all([
      client.getToken(selectedMint).catch(() => null),
      client
        .getCandles(selectedMint, tf)
        .then((r) => r.candles || [])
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
  }, [client, selectedMint, tf]);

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
        time: c.t as any,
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

  const quoteVersion = useRef(0);
  const fetchQuote = async () => {
    const version = ++quoteVersion.current;
    if (!client || !selectedMint) return;
    setTradeErr(null);
    setQuoting(true);
    try {
      const w = solanaWallet || 'So11111111111111111111111111111111111111112';
      const res =
        side === 'buy'
          ? await client.quoteBuy(w, selectedMint, parseFloat(usdInput))
          : await client.quoteSell(
              w,
              selectedMint,
              BigInt(
                Math.floor(parseFloat(tokenSellInput) * Math.pow(10, tokenDetail?.decimals ?? 6)),
              ).toString(),
            );
      if (quoteVersion.current === version) setQuote(res.quote);
    } catch (e: any) {
      setTradeErr(e.message || 'Quote failed');
      setQuote(null);
    } finally {
      setQuoting(false);
    }
  };

  const runLiquidityProbe = async () => {
    if (!client || !selectedMint) return;
    const dec = tokenDetail?.decimals ?? 6;
    const wallet = solanaWallet || 'So11111111111111111111111111111111111111112';
    const results = await Promise.all(
      [10, 100, 1000].map(async (usd) => {
        try {
          const r = await client.quoteBuy(wallet, selectedMint, usd);
          return {
            usd,
            tokensOut: Number(r.quote.amountOut) / Math.pow(10, dec),
            route: (r.quote.route || ['Solana DEX']).join(' → '),
          };
        } catch {
          return { usd, tokensOut: 0, route: 'Insufficient depth' };
        }
      }),
    );
    setProbes(results);
  };

  const executeSwap = async () => {
    setFill(null);
    setHarvestResult(null);
    if (!client || !selectedMint) return;
    if (!solanaWallet || !solanaProvider) {
      onRequireWallet();
      return;
    }
    setTradeErr(null);
    setTxSignature(null);
    setExecuting(true);
    try {
      const dec = tokenDetail?.decimals ?? 6;
      const body =
        side === 'buy'
          ? {
              wallet: solanaWallet,
              mint: selectedMint,
              side: 'buy' as const,
              usd: parseFloat(usdInput),
            }
          : {
              wallet: solanaWallet,
              mint: selectedMint,
              side: 'sell' as const,
              amount: BigInt(Math.floor(parseFloat(tokenSellInput) * Math.pow(10, dec))).toString(),
            };
      const built = await client.buildTrade(body);
      const signedB64 = await signBase64SolanaTx(solanaProvider, built.transaction);
      const submitted = await client.submitTrade({
        wallet: solanaWallet,
        mint: selectedMint,
        signed_transaction: signedB64,
        fingerprint: built.fingerprint,
      });
      setTxSignature(submitted.signature);
      if (signedIn && verification) {
        const pending = {
          signature: submitted.signature,
          mint: selectedMint,
          split: side === 'sell' && harvestEnabled ? harvestPct : 0,
        };
        sessionStorage.setItem(storageKey, JSON.stringify(pending));
        setPending(pending);
        await verifyTrade(pending);
      }
    } catch (e: any) {
      setTradeErr(e?.message || 'Transaction failed');
    } finally {
      setExecuting(false);
    }
  };

  const storageKey = 'denpay-fill-' + solanaWallet;
  const [pending, setPending] = useState<any>(() =>
    JSON.parse(sessionStorage.getItem(storageKey) || 'null'),
  );
  const [fill, setFill] = useState<any>();
  const verifyTrade = async (item: any) => {
    setHarvesting(true);
    setTradeErr(null);
    setHarvestResult(null);
    try {
      const data = await verifyFinalized('/api/vault/swaps', {
        mint: item.mint,
        signature: item.signature,
      });
      setFill(data);
      if (item.split && Number(data.eligible) > 0) {
        const res = await apiRequest('/api/vault/harvest', {
          method: 'POST',
          body: JSON.stringify({
            signature: item.signature,
            split_to_card_pct: String(item.split / 100),
          }),
        });
        setHarvestResult(res);
        onHarvestCreated(res.payment);
      }
      sessionStorage.removeItem(storageKey);
      setPending(null);
    } catch (e: any) {
      setTradeErr(e.message);
    } finally {
      setHarvesting(false);
    }
  };
  useEffect(() => {
    quoteVersion.current++;
    setQuote(null);
    setTradeErr(null);
  }, [selectedMint, side, usdInput, tokenSellInput, solanaWallet]);
  const validInput = !!tokenDetail && Number(side === 'buy' ? usdInput : tokenSellInput) > 0;
  const decimals = tokenDetail?.decimals ?? 6;
  const formattedOut = quote
    ? side === 'buy'
      ? `${(Number(quote.amountOut) / Math.pow(10, decimals)).toLocaleString(undefined, { maximumFractionDigits: 4 })} ${tokenDetail?.symbol || ''}`
      : `$${(Number(quote.amountOut) / 1_000_000).toFixed(2)} USDC`
    : null;
  const feeOut =
    quote?.feeOut != null
      ? (Number(quote.feeOut) / 10 ** (side === 'buy' ? decimals : 6)).toLocaleString('en-US', {
          maximumSignificantDigits: 5,
        })
      : null;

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
                  {terminalConfig?.hosted_url && (
                    <a
                      href={terminalConfig.hosted_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-[#737882] hover:text-white"
                    >
                      Vibed <ExternalLink className="size-3" />
                    </a>
                  )}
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
              <span className="font-mono text-[10px] text-[#737882]">
                {terminalConfig?.fee_percent != null ? `Fee ${terminalConfig.fee_percent}%` : ''}
              </span>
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
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#050507] p-1">
              <button
                onClick={() => {
                  setSide('buy');
                  setQuote(null);
                }}
                className={`rounded-md py-1.5 text-xs font-semibold ${
                  side === 'buy' ? 'bg-white/12 text-white' : 'text-[#737882]'
                }`}
              >
                Buy
              </button>
              <button
                onClick={() => {
                  setSide('sell');
                  setQuote(null);
                }}
                className={`rounded-md py-1.5 text-xs font-semibold ${
                  side === 'sell' ? 'bg-rose-500/20 text-rose-300' : 'text-[#737882]'
                }`}
              >
                Sell
              </button>
            </div>

            <div className="rounded-lg border border-white/[0.08] bg-[#050507] p-3.5">
              <div className="flex items-center justify-between text-[11px] text-[#737882]">
                <span>You pay</span>
                <span className="font-mono">{side === 'buy' ? 'USDC' : tokenDetail?.symbol}</span>
              </div>
              {side === 'buy' ? (
                <>
                  <input
                    type="number"
                    aria-label="USDC amount"
                    value={usdInput}
                    onChange={(e) => setUsdInput(e.target.value)}
                    className="mt-1.5 w-full min-w-0 bg-transparent font-mono text-2xl font-semibold text-white focus:outline-none"
                  />
                  <div className="mt-2 flex gap-1.5">
                    {[10, 25, 100, 500].map((v) => (
                      <button
                        key={v}
                        onClick={() => setUsdInput(String(v))}
                        className="rounded border border-white/[0.08] px-2 py-0.5 font-mono text-[10px] text-[#8e929b] hover:text-white"
                      >
                        ${v}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <input
                  type="number"
                  placeholder="0"
                  aria-label="Token amount"
                  value={tokenSellInput}
                  onChange={(e) => setTokenSellInput(e.target.value)}
                  className="mt-1.5 w-full min-w-0 bg-transparent font-mono text-2xl font-semibold text-white focus:outline-none"
                />
              )}
            </div>

            <div className="rounded-lg border border-white/[0.08] bg-[#050507] p-3.5">
              <div className="flex items-center justify-between text-[11px] text-[#737882]">
                <span>Estimated output</span>
                <span className="font-mono">{side === 'buy' ? tokenDetail?.symbol : 'USDC'}</span>
              </div>
              <div className="mt-1.5 font-mono text-base font-semibold text-white">
                {formattedOut || '—'}
              </div>
              {feeOut && (
                <div className="mt-1 font-mono text-[10px] text-[#5c606a]">
                  Fee {feeOut} {side === 'buy' ? tokenDetail?.symbol : 'USDC'} ·{' '}
                  {(quote?.route || ['Solana DEX']).join(' → ')}
                </div>
              )}
            </div>

            {signedIn && verification && side === 'sell' && (
              <div className="rounded-lg border border-white/[0.08] bg-white/[0.02] p-3.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-white">
                    {sandbox ? 'Test payment' : 'Request a top-up'} · {harvestPct}% of eligible
                    profit
                  </span>
                  <input
                    type="checkbox"
                    aria-label="Create card payment after sale"
                    checked={harvestEnabled}
                    onChange={(e) => setHarvestEnabled(e.target.checked)}
                    className="size-4 accent-emerald-400"
                  />
                </div>
                <input
                  type="range"
                  aria-label="Sale allocation percentage"
                  min={10}
                  max={50}
                  step={5}
                  value={harvestPct}
                  onChange={(e) => setHarvestPct(Number(e.target.value))}
                  className="mt-2.5 w-full accent-emerald-400"
                />
              </div>
            )}

            <div className="space-y-2">
              <button
                onClick={fetchQuote}
                disabled={quoting || !validInput}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/[0.1] py-2 text-xs font-medium text-white hover:bg-white/[0.04] disabled:opacity-40"
              >
                <ArrowDownUp className="size-3.5" />
                {quoting ? 'Quoting...' : 'Get quote'}
              </button>
              <div className="text-xs text-[#8e929b]">Solana mainnet · Swaps use real funds</div>
              <button
                onClick={executeSwap}
                disabled={
                  !!pending ||
                  harvesting ||
                  executing ||
                  (!!solanaWallet && (!validInput || !quote))
                }
                className="w-full rounded-lg py-2.5 text-xs font-semibold text-[#050507] transition hover:opacity-90 disabled:opacity-40"
                style={{ backgroundColor: side === 'buy' ? accent : '#fb7185' }}
              >
                {executing
                  ? 'Signing...'
                  : solanaWallet
                    ? 'Review swap · mainnet'
                    : 'Connect wallet'}
              </button>
              {!verification && (
                <p className="text-xs text-gray-400">
                  Trade verification is unavailable. Swaps here won’t count toward card payments.
                </p>
              )}
              {verification && !signedIn && (
                <p className="text-xs text-gray-400">
                  Sign in with Solana before trading to record purchase costs and use profit for
                  card payments.
                </p>
              )}
              {signedIn && pending && (
                <div className="space-y-2 text-xs">
                  <button
                    className="btn"
                    disabled={harvesting}
                    onClick={() => verifyTrade(pending)}
                  >
                    {harvesting ? 'Checking finality…' : 'Retry verification'}
                  </button>
                  <a
                    href={'https://solscan.io/tx/' + pending.signature}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Submitted swap ↗
                  </a>
                  {!harvesting && (
                    <button
                      className="block underline"
                      onClick={() => {
                        sessionStorage.removeItem(storageKey);
                        setPending(null);
                      }}
                    >
                      Dismiss pending check
                    </button>
                  )}
                </div>
              )}
              {fill && (
                <div className="text-sm space-y-2">
                  Verified cost · ${Number(fill.basis).toFixed(2)}
                  {Number(fill.usdc) > 0 && (
                    <p>Realized · ${Number(fill.realized).toFixed(2)} USDC</p>
                  )}
                  <p className="text-xs text-gray-400">
                    {Number(fill.eligible) > 0 && !harvestResult && (
                      <a className="textlink" href="#lending">
                        Review debt repayment and card split ↗
                      </a>
                    )}
                    Recorded swaps only. Network fees in SOL are excluded.
                  </p>
                </div>
              )}
            </div>

            {tradeErr && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-200">
                {tradeErr}
              </div>
            )}
            {txSignature && (
              <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs text-emerald-200">
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="size-3.5" /> Submitted
                </span>
                <a
                  href={`https://solscan.io/tx/${txSignature}`}
                  target="_blank"
                  rel="noreferrer"
                  className="underline"
                >
                  Solscan ↗
                </a>
              </div>
            )}
            {harvestResult?.payment && (
              <div className="rounded-lg border border-white/[0.1] bg-[#050507] p-3 font-mono text-[11px] text-[#c4c9d2]">
                Payment request <b className="text-white">{harvestResult.payment.id}</b> · Pay{' '}
                {harvestResult.payment.pay_amount} USDC
                {sandbox ? (
                  <a href="/app#vault" className="textlink">
                    View test payments
                  </a>
                ) : (
                  harvestResult.payment.checkout_url && (
                    <a
                      href={harvestResult.payment.checkout_url}
                      className="textlink"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Review checkout
                    </a>
                  )
                )}
              </div>
            )}
          </div>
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
