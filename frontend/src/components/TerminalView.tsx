import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createChart, ColorType, LineStyle } from 'lightweight-charts';
import {
  AlertTriangle,
  ArrowDownUp,
  CheckCircle2,
  ExternalLink,
  Search,
  ShieldCheck,
  Sparkles,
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
import { apiRequest } from '../lib/api';

interface TerminalViewProps {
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
  if (n === undefined || n === null || Number.isNaN(n)) return '—';
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
};

const fmtPrice = (p?: number) => {
  if (p === undefined || p === null || Number.isNaN(p)) return '—';
  if (p === 0) return '$0.00';
  if (p < 0.0001) return `$${p.toFixed(8)}`;
  if (p < 1) return `$${p.toFixed(5)}`;
  return `$${p.toLocaleString(undefined, { maximumFractionDigits: 4 })}`;
};

const MiniSparkline: React.FC<{ data?: number[]; positive: boolean }> = ({ data, positive }) => {
  const pts = data && data.length >= 2 ? data : positive ? [10, 11, 10.5, 13, 14] : [14, 13, 13.5, 11, 10];
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 1;
  const poly = pts
    .map((v, i) => {
      const x = (i / (pts.length - 1)) * 48;
      const y = 16 - ((v - min) / span) * 14;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg viewBox="0 0 48 18" className="h-4 w-12 shrink-0">
      <polyline
        fill="none"
        stroke={positive ? '#22d39a' : '#fb7185'}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={poly}
      />
    </svg>
  );
};

export const TerminalView: React.FC<TerminalViewProps> = ({
  client,
  terminalConfig,
  solanaWallet,
  solanaProvider,
  onRequireWallet,
  onHarvestCreated,
}) => {
  const accent = terminalConfig?.accent_color || '#22d39a';
  const [tokens, setTokens] = useState<TerminalToken[]>([]);
  const [listTab, setListTab] = useState<ListTab>('trending');
  const [searchQ, setSearchQ] = useState('');
  const [searchResults, setSearchResults] = useState<TerminalToken[] | null>(null);
  const [loadingTokens, setLoadingTokens] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedMint, setSelectedMint] = useState<string | null>(null);
  const [tokenDetail, setTokenDetail] = useState<TerminalToken | null>(null);
  const [tf, setTf] = useState<Timeframe>('5m');
  const [candles, setCandles] = useState<TerminalCandle[]>([]);
  const [trades, setTrades] = useState<TerminalTrade[]>([]);
  const [holders, setHolders] = useState<TerminalHolder[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [forensicTab, setForensicTab] = useState<'trades' | 'holders'>('trades');

  // Swap Panel state
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [usdInput, setUsdInput] = useState('100');
  const [tokenSellInput, setTokenSellInput] = useState('100000');
  const [quote, setQuote] = useState<TerminalQuoteResponse['quote'] | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [tradeErr, setTradeErr] = useState<string | null>(null);
  const [txSignature, setTxSignature] = useState<string | null>(null);

  // Signature Mockup #3 Auto-Harvest Profit -> Virtual Card
  const [harvestEnabled, setHarvestEnabled] = useState(true);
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
        const list = res.tokens || [];
        setTokens(list);
        if (list.length > 0 && !selectedMint) {
          const sorted = [...list].sort(
            (a, b) => (a.trendingRank ?? 9999) - (b.trendingRank ?? 9999)
          );
          setSelectedMint(sorted[0].mint);
        }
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

    Promise.all([
      client.getToken(selectedMint).catch(() => null),
      client.getCandles(selectedMint, tf).catch(() => ({ candles: [] })),
      client.getTrades(selectedMint).catch(() => ({ trades: [] })),
      client.getHolders(selectedMint).catch(() => ({ holders: [] })),
    ])
      .then(([tok, cdl, trd, hld]) => {
        if (!alive) return;
        const fallback = tokens.find((t) => t.mint === selectedMint) || null;
        setTokenDetail(tok ? { ...fallback, ...tok } : fallback);
        setCandles(cdl.candles || []);
        setTrades((trd.trades || []).slice(0, 20));
        setHolders((hld.holders || []).slice(0, 12));
      })
      .finally(() => alive && setLoadingDetail(false));

    return () => {
      alive = false;
    };
  }, [client, selectedMint, tf]);

  // Render Candlestick Chart WITH Mockup #3 dashed emerald "Auto-Harvest Profit → Virtual Card" Price Line!
  useEffect(() => {
    const el = chartContainerRef.current;
    if (!el) return;
    el.innerHTML = '';
    if (candles.length === 0) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#0a0e14' },
        textColor: '#94a3b8',
      },
      grid: {
        vertLines: { color: '#131b26' },
        horzLines: { color: '#131b26' },
      },
      width: el.clientWidth,
      height: 340,
      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        borderColor: '#1b2430',
      },
      rightPriceScale: {
        borderColor: '#1b2430',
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
      const lastClose = formatted[formatted.length - 1].close;
      // Signature Mockup #3 dashed Auto-Harvest Target line (+8% above current close)
      series.createPriceLine({
        price: lastClose * 1.08,
        color: accent,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'Auto-Harvest Profit → Virtual Card',
      });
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
    return [...tokens].sort(
      (a, b) => (a.trendingRank ?? 9999) - (b.trendingRank ?? 9999)
    );
  }, [tokens, listTab, searchResults]);

  const top10Pct = useMemo(
    () => holders.slice(0, 10).reduce((s, h) => s + (h.pct || 0), 0),
    [holders]
  );

  const fetchQuote = async () => {
    if (!client || !selectedMint) return;
    setTradeErr(null);
    setQuoting(true);
    try {
      const dummyOrWallet =
        solanaWallet || 'So11111111111111111111111111111111111111112';
      let res: TerminalQuoteResponse;
      if (side === 'buy') {
        const usd = parseFloat(usdInput);
        if (Number.isNaN(usd) || usd < 1 || usd > 10000) {
          throw new Error('Buy amount must be between $1 and $10,000 USDC.');
        }
        res = await client.quoteBuy(dummyOrWallet, selectedMint, usd);
      } else {
        const dec = tokenDetail?.decimals ?? 6;
        const humanAmt = parseFloat(tokenSellInput);
        if (Number.isNaN(humanAmt) || humanAmt <= 0) {
          throw new Error('Enter a valid token amount to sell.');
        }
        const baseUnits = BigInt(Math.floor(humanAmt * Math.pow(10, dec))).toString();
        res = await client.quoteSell(dummyOrWallet, selectedMint, baseUnits);
      }
      setQuote(res.quote);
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
    const sizes = [10, 100, 1000];
    const results = await Promise.all(
      sizes.map(async (usd) => {
        try {
          const r = await client.quoteBuy(wallet, selectedMint, usd);
          const outNum = Number(r.quote.amountOut) / Math.pow(10, dec);
          return { usd, tokensOut: outNum, route: (r.quote.route || ['Solana DEX']).join(' → ') };
        } catch {
          return { usd, tokensOut: 0, route: 'Insufficient depth' };
        }
      })
    );
    setProbes(results);
  };

  const executeSwap = async () => {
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
          ? { wallet: solanaWallet, mint: selectedMint, side: 'buy' as const, usd: parseFloat(usdInput) }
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

      if (side === 'sell' && harvestEnabled && built.quote?.amountOut) {
        const outUsdc = Number(built.quote.amountOut) / 1_000_000;
        if (outUsdc * (harvestPct / 100) >= 9) {
          await triggerHarvest(outUsdc, submitted.signature);
        }
      }
    } catch (e: any) {
      setTradeErr(e?.message || 'Transaction failed or rejected');
    } finally {
      setExecuting(false);
    }
  };

  const triggerHarvest = async (grossUsd: number, sig?: string) => {
    if (!tokenDetail) return;
    setHarvesting(true);
    setTradeErr(null);
    try {
      const res = await apiRequest<any>('/api/vault/harvest', {
        method: 'POST',
        body: JSON.stringify({
          source_mint: tokenDetail.mint,
          source_symbol: tokenDetail.symbol,
          gross_profit_usd: grossUsd,
          split_to_card_pct: harvestPct / 100,
          solana_swap_signature: sig,
        }),
      });
      setHarvestResult(res);
      onHarvestCreated(res.payment);
    } catch (e: any) {
      setTradeErr(e.message);
    } finally {
      setHarvesting(false);
    }
  };

  const decimals = tokenDetail?.decimals ?? 6;
  const formattedOut = quote
    ? side === 'buy'
      ? `${(Number(quote.amountOut) / Math.pow(10, decimals)).toLocaleString(undefined, { maximumFractionDigits: 4 })} ${tokenDetail?.symbol || ''}`
      : `$${(Number(quote.amountOut) / 1_000_000).toFixed(2)} USDC`
    : null;
  const feeUsd = quote ? (Number(quote.feeOut) / 1_000_000).toFixed(4) : null;

  return (
    <div className="space-y-4">
      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          <AlertTriangle className="size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* 3-COLUMN MOCKUP #3 LAYOUT: Token List | Chart + Safety Pill | Swap + Auto-Harvest */}
      <div className="grid gap-4 xl:grid-cols-12">
        {/* COL 1: Token List + Sparklines */}
        <div className="obsidian-card flex flex-col rounded-2xl xl:col-span-3">
          <div className="border-b border-[#161f2b] p-3.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-500" />
              <input
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Search tokens, tickers..."
                className="w-full rounded-xl border border-[#1f2937] bg-[#070a0f] py-2 pl-9 pr-3 text-xs text-white placeholder-slate-500 focus:border-emerald-500/60 focus:outline-none"
              />
            </div>

            <div className="mt-2.5 grid grid-cols-3 gap-1 rounded-xl bg-[#070a0f] p-1">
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
                    className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                      active ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {lbl}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="max-h-[640px] divide-y divide-[#131a23] overflow-y-auto">
            {loadingTokens ? (
              <div className="p-6 text-center text-xs text-slate-400">
                Loading live Solana tokens...
              </div>
            ) : (
              visibleTokens.slice(0, 60).map((t) => {
                const selected = t.mint === selectedMint;
                const ch = t.change24h ?? 0;
                return (
                  <button
                    key={t.mint}
                    onClick={() => setSelectedMint(t.mint)}
                    className={`flex w-full items-center justify-between gap-2 px-3.5 py-3 text-left transition ${
                      selected ? 'bg-emerald-500/10' : 'hover:bg-[#101620]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {t.logo ? (
                        <img
                          src={t.logo}
                          alt={t.symbol}
                          className="size-7 shrink-0 rounded-full bg-slate-800 object-cover"
                        />
                      ) : (
                        <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-slate-800 text-[11px] font-bold text-slate-300">
                          {t.symbol?.slice(0, 2)}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1">
                          <span className="truncate text-xs font-bold text-white">{t.symbol}</span>
                          {t.stock && (
                            <span className="rounded bg-sky-500/15 px-1 text-[9px] font-semibold text-sky-300">
                              STOCK
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[10px] text-slate-500">
                          {t.name}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <MiniSparkline data={t.spark} positive={ch >= 0} />
                      <div className="shrink-0 text-right font-mono">
                        <div className="text-xs font-semibold text-white">{fmtPrice(t.price)}</div>
                        <div
                          className={`text-[10px] ${ch >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}
                        >
                          {ch >= 0 ? '+' : ''}
                          {ch.toFixed(2)}%
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* COL 2: Main Candlestick Chart + Safety Pill + Forensics */}
        <div className="space-y-4 xl:col-span-6">
          <div className="obsidian-card rounded-2xl p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    {tokenDetail?.symbol || 'SOL'} / USDC
                  </span>
                  {terminalConfig?.hosted_url && (
                    <a
                      href={terminalConfig.hosted_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-[#1f2c3c] bg-[#0c121a] px-2 py-0.5 text-[10px] text-slate-300 hover:text-emerald-300"
                    >
                      Hosted Terminal <ExternalLink className="size-2.5" />
                    </a>
                  )}
                </div>
                <div className="mt-1 flex items-baseline gap-2.5 font-mono">
                  <span className="text-2xl font-bold text-white">
                    {fmtPrice(tokenDetail?.price)}
                  </span>
                  <span
                    className={`text-sm font-semibold ${
                      (tokenDetail?.change24h ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {(tokenDetail?.change24h ?? 0) >= 0 ? '+' : ''}
                    {(tokenDetail?.change24h ?? 0).toFixed(2)}%
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap gap-4 font-mono text-xs">
                <div>
                  <div className="text-[10px] text-slate-500">MKT CAP</div>
                  <div className="font-semibold text-slate-200">{fmtUsd(tokenDetail?.mcap)}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">24H VOL</div>
                  <div className="font-semibold text-slate-200">{fmtUsd(tokenDetail?.volume24h)}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">HOLDERS</div>
                  <div className="font-semibold text-slate-200">
                    {tokenDetail?.holders?.toLocaleString() ?? '—'}
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#151e29] pt-3">
              <div className="flex gap-1">
                {(['1m', '5m', '15m', '1h', '4h', '1D'] as Timeframe[]).map((t) => (
                  <button
                    key={t}
                    onClick={() => setTf(t)}
                    className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-semibold ${
                      tf === t
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'text-slate-400 hover:bg-[#131b26] hover:text-white'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <button
                onClick={runLiquidityProbe}
                className="inline-flex items-center gap-1 rounded-lg border border-[#223041] bg-[#101620] px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-[#162030]"
              >
                <TrendingUp className="size-3.5" />
                Probe $10 / $100 / $1K Depth
              </button>
            </div>

            <div className="mt-3 min-h-[340px] w-full overflow-hidden rounded-xl border border-[#141d28] bg-[#0a0e14]">
              {loadingDetail && candles.length === 0 ? (
                <div className="flex h-[340px] items-center justify-center text-xs text-slate-500">
                  Loading live OHLCV candles...
                </div>
              ) : candles.length === 0 ? (
                <div className="flex h-[340px] items-center justify-center text-xs text-slate-500">
                  No candle history for this timeframe.
                </div>
              ) : (
                <div ref={chartContainerRef} className="w-full" />
              )}
            </div>

            {/* Signature Mockup #3 Bottom Safety Check Trust Pill */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-2 text-emerald-300">
                <ShieldCheck className="size-4 shrink-0" />
                <span>
                  <b>Safety Check:</b>{' '}
                  {tokenDetail?.mintRevoked ? 'Mint Revoked' : 'Standard Mint'} · Top 10 Holders:{' '}
                  <b>{top10Pct.toFixed(1)}%</b> (
                  {top10Pct > 50 ? 'Concentrated' : top10Pct > 30 ? 'Moderate' : 'Healthy'})
                </span>
              </div>
              <span className="font-mono text-[10px] text-slate-400">
                Fee {terminalConfig?.fee_percent ?? 0.7}%
              </span>
            </div>

            {probes.length > 0 && (
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                {probes.map((p) => (
                  <div
                    key={p.usd}
                    className="rounded-xl border border-[#1a2432] bg-[#080c12] p-2.5 font-mono text-[11px]"
                  >
                    <div className="text-slate-400">Buy ${p.usd} Probe</div>
                    <div className="mt-0.5 font-bold text-white">
                      {p.tokensOut > 0
                        ? `${p.tokensOut.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${tokenDetail?.symbol}`
                        : 'No route'}
                    </div>
                    <div className="text-[10px] text-emerald-400">{p.route}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Clean Tabbed Trades / Holders Panel */}
          <div className="obsidian-card rounded-2xl p-4">
            <div className="flex items-center gap-2 border-b border-[#161f2b] pb-2.5">
              <button
                onClick={() => setForensicTab('trades')}
                className={`rounded-lg px-3 py-1 text-xs font-semibold ${
                  forensicTab === 'trades' ? 'bg-[#16202e] text-white' : 'text-slate-400'
                }`}
              >
                Latest On-Chain Trades ({trades.length})
              </button>
              <button
                onClick={() => setForensicTab('holders')}
                className={`rounded-lg px-3 py-1 text-xs font-semibold ${
                  forensicTab === 'holders' ? 'bg-[#16202e] text-white' : 'text-slate-400'
                }`}
              >
                Top Holders Forensics ({holders.length})
              </button>
            </div>

            <div className="mt-3 max-h-[160px] space-y-1.5 overflow-y-auto font-mono text-[11px]">
              {forensicTab === 'trades' ? (
                trades.length === 0 ? (
                  <div className="text-slate-500">No recent trades available.</div>
                ) : (
                  trades.slice(0, 12).map((tr, idx) => (
                    <div key={tr.id || idx} className="flex items-center justify-between">
                      <span
                        className={`font-semibold uppercase ${
                          tr.side === 'buy' ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {tr.side}
                      </span>
                      <span className="text-white">${(tr.usd ?? 0).toFixed(2)}</span>
                      <span className="text-slate-400">{fmtPrice(tr.price)}</span>
                      <a
                        href={`https://solscan.io/tx/${tr.tx}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-sky-400 hover:underline"
                      >
                        Solscan ↗
                      </a>
                    </div>
                  ))
                )
              ) : holders.length === 0 ? (
                <div className="text-slate-500">No holder data available.</div>
              ) : (
                holders.slice(0, 10).map((h, i) => (
                  <div key={h.wallet + i} className="flex items-center justify-between">
                    <span className="text-slate-400">
                      #{i + 1} {h.wallet.slice(0, 6)}…{h.wallet.slice(-4)}
                    </span>
                    <span className="text-slate-200">{(h.pct ?? 0).toFixed(2)}%</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* COL 3: Mockup #3 Buy/Sell Card with Signature Auto-Harvest Slider */}
        <div className="obsidian-card flex flex-col justify-between rounded-2xl p-5 xl:col-span-3">
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#070a0f] p-1">
              <button
                onClick={() => {
                  setSide('buy');
                  setQuote(null);
                }}
                className={`rounded-lg py-2 text-xs font-bold transition ${
                  side === 'buy' ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400'
                }`}
              >
                Buy
              </button>
              <button
                onClick={() => {
                  setSide('sell');
                  setQuote(null);
                }}
                className={`rounded-lg py-2 text-xs font-bold transition ${
                  side === 'sell' ? 'bg-rose-500/20 text-rose-300' : 'text-slate-400'
                }`}
              >
                Sell
              </button>
            </div>

            {/* You Pay Box */}
            <div className="rounded-xl border border-[#1d2734] bg-[#070a0f] p-3.5">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>You Pay</span>
                <span className="font-mono">{side === 'buy' ? 'USDC (Solana)' : tokenDetail?.symbol}</span>
              </div>
              {side === 'buy' ? (
                <>
                  <input
                    type="number"
                    value={usdInput}
                    onChange={(e) => setUsdInput(e.target.value)}
                    className="mt-1.5 w-full bg-transparent font-mono text-2xl font-bold text-white focus:outline-none"
                  />
                  <div className="mt-2 flex gap-1.5">
                    {[10, 25, 100, 500].map((v) => (
                      <button
                        key={v}
                        onClick={() => setUsdInput(String(v))}
                        className="rounded-md border border-[#1f2937] bg-[#111722] px-2 py-0.5 font-mono text-[10px] text-slate-300 hover:text-white"
                      >
                        ${v}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <input
                  type="number"
                  value={tokenSellInput}
                  onChange={(e) => setTokenSellInput(e.target.value)}
                  className="mt-1.5 w-full bg-transparent font-mono text-2xl font-bold text-white focus:outline-none"
                />
              )}
            </div>

            {/* You Receive Box */}
            <div className="rounded-xl border border-[#1d2734] bg-[#070a0f] p-3.5">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>You Receive (Est.)</span>
                <span className="font-mono">{side === 'buy' ? tokenDetail?.symbol : 'USDC'}</span>
              </div>
              <div className="mt-1.5 font-mono text-lg font-bold text-emerald-300">
                {formattedOut || 'Click Quote to preview'}
              </div>
              {feeUsd && (
                <div className="mt-1 font-mono text-[10px] text-slate-500">
                  Total fee: ${feeUsd} USDC · Route: {(quote?.route || ['Solana DEX']).join(' → ')}
                </div>
              )}
            </div>

            {/* Signature Mockup #3 Highlighted Auto-Harvest Profit Slider */}
            <div className="rounded-xl border border-emerald-500/35 bg-gradient-to-br from-emerald-500/12 to-emerald-500/5 p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="text-xs font-semibold leading-snug text-white">
                  Send <span className="text-emerald-300">{harvestPct}%</span> of profit straight to
                  my DenPay Virtual Card
                </div>
                <input
                  type="checkbox"
                  checked={harvestEnabled}
                  onChange={(e) => setHarvestEnabled(e.target.checked)}
                  className="mt-0.5 size-4 accent-emerald-400"
                />
              </div>
              <input
                type="range"
                min={10}
                max={70}
                step={5}
                value={harvestPct}
                onChange={(e) => setHarvestPct(Number(e.target.value))}
                className="mt-3 w-full accent-emerald-400"
              />
              <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-400">
                <span>{100 - harvestPct}% Locked Principal</span>
                <span className="text-emerald-300">{harvestPct}% → Virtual Card</span>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="space-y-2">
              <button
                onClick={fetchQuote}
                disabled={quoting || !selectedMint}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#243244] bg-[#111822] py-2.5 text-xs font-semibold text-white hover:bg-[#172231] disabled:opacity-50"
              >
                <ArrowDownUp className="size-3.5" />
                {quoting ? 'Fetching Live Quote...' : 'Preview Live Quote'}
              </button>

              <button
                onClick={executeSwap}
                disabled={executing || !selectedMint}
                className="w-full rounded-xl py-3 text-sm font-bold text-[#04110b] transition hover:opacity-90 disabled:opacity-50"
                style={{ backgroundColor: side === 'buy' ? accent : '#fb7185' }}
              >
                {executing
                  ? 'Signing Transaction...'
                  : solanaWallet
                  ? 'Swap Now'
                  : 'Connect Wallet & Swap'}
              </button>

              <button
                onClick={() => triggerHarvest(100)}
                disabled={harvesting || !tokenDetail}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/5 py-2 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/15 disabled:opacity-50"
              >
                <Sparkles className="size-3.5" />
                {harvesting
                  ? 'Building Checkout...'
                  : `Test Harvest: $100 Profit → $${harvestPct} Virtual Card`}
              </button>
            </div>

            {tradeErr && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-200">
                {tradeErr}
              </div>
            )}

            {txSignature && (
              <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
                <span className="flex items-center gap-1.5 font-semibold">
                  <CheckCircle2 className="size-4" /> Confirmed!
                </span>
                <a
                  href={`https://solscan.io/tx/${txSignature}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 underline"
                >
                  Solscan <ExternalLink className="size-3" />
                </a>
              </div>
            )}

            {harvestResult?.payment && (
              <div className="rounded-xl border border-emerald-500/30 bg-[#07130e] p-3 text-xs">
                <div className="font-semibold text-emerald-300">
                  Profit Harvest Checkout Ready
                </div>
                <div className="mt-1 font-mono text-[11px] text-slate-300">
                  Kept: ${harvestResult.allocation.retained_principal_usd} · Card: $
                  {harvestResult.allocation.allocated_to_card_usd}
                </div>
                <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                  Order {harvestResult.payment.id} · Pay {harvestResult.payment.pay_amount} USDC
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
