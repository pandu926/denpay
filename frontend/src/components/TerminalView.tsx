import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createChart, ColorType } from 'lightweight-charts';
import {
  AlertTriangle,
  ArrowDownUp,
  CheckCircle2,
  ExternalLink,
  Search,
  ShieldAlert,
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

  // Swap Panel state
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [usdInput, setUsdInput] = useState('25');
  const [tokenSellInput, setTokenSellInput] = useState('100000');
  const [quote, setQuote] = useState<TerminalQuoteResponse['quote'] | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [tradeErr, setTradeErr] = useState<string | null>(null);
  const [txSignature, setTxSignature] = useState<string | null>(null);

  // Auto-Harvest Profit -> Virtual Card
  const [harvestEnabled, setHarvestEnabled] = useState(true);
  const [harvestPct, setHarvestPct] = useState(35);
  const [harvesting, setHarvesting] = useState(false);
  const [harvestResult, setHarvestResult] = useState<any>(null);

  // Liquidity Cliff Probe ($10 / $100 / $1000)
  const [probes, setProbes] = useState<{ usd: number; tokensOut: number; route: string }[]>([]);

  const chartContainerRef = useRef<HTMLDivElement | null>(null);

  // Fetch initial token list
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

  // Search debounce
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

  // Load selected token detail + candles + trades + holders
  useEffect(() => {
    if (!client || !selectedMint) return;
    let alive = true;
    setLoadingDetail(true);
    setQuote(null);
    setTxSignature(null);
    setTradeErr(null);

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

  // Render Lightweight Candlestick Chart
  useEffect(() => {
    const el = chartContainerRef.current;
    if (!el) return;
    el.innerHTML = '';
    if (candles.length === 0) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#0b0f15' },
        textColor: '#94a3b8',
      },
      grid: {
        vertLines: { color: '#141c27' },
        horzLines: { color: '#141c27' },
      },
      width: el.clientWidth,
      height: 310,
      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        borderColor: '#1e293b',
      },
      rightPriceScale: {
        borderColor: '#1e293b',
      },
    });

    const series = chart.addCandlestickSeries({
      upColor: accent,
      downColor: '#f43f5e',
      borderVisible: false,
      wickUpColor: accent,
      wickDownColor: '#f43f5e',
    });

    // Deduplicate & sort strictly ascending by timestamp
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

  // Displayed tokens per tab
  const visibleTokens = useMemo(() => {
    if (searchResults !== null) return searchResults;
    if (listTab === 'stocks') {
      return tokens.filter((t) => t.stock);
    }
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

  // Request live quote from Vibed Terminal API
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

  // Multi-size liquidity cliff probe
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

  // Execute non-custodial swap: /build -> wallet sign -> /submit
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

      // If selling with Auto-Harvest Profit -> Virtual Card enabled, create Vibed payment order automatically!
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
      {/* Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#1a222d] bg-[#0b0f15] px-5 py-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-block size-2 rounded-full bg-emerald-400 animate-pulse" />
            <h1 className="text-lg font-bold text-white">
              {terminalConfig?.name || 'Denpay'} Live Solana Trading Terminal
            </h1>
            {terminalConfig && (
              <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                Fee {terminalConfig.fee_percent}% · Non-Custodial
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            Powered by Vibed Terminal API (Mainnet) · Real-time OHLCV candles, holder forensics, &amp;
            1-click Profit Harvest → Virtual Card.
          </p>
        </div>
        {terminalConfig?.hosted_url && (
          <a
            href={terminalConfig.hosted_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#243040] bg-[#111822] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-emerald-500/40 hover:text-white"
          >
            Open Hosted Terminal ({terminalConfig.hosted_url.replace('https://', '')})
            <ExternalLink className="size-3.5" />
          </a>
        )}
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          <AlertTriangle className="size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Main 3-column Institutional Terminal Layout */}
      <div className="grid gap-4 xl:grid-cols-12">
        {/* LEFT: Token List + Search */}
        <div className="flex flex-col rounded-2xl border border-[#1a222d] bg-[#0b0f15] xl:col-span-4">
          <div className="border-b border-[#161e28] p-3.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-500" />
              <input
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Search symbol, name, or Solana mint..."
                className="w-full rounded-xl border border-[#1f2937] bg-[#06090e] py-2 pl-9 pr-3 text-xs text-white placeholder-slate-500 focus:border-emerald-500/60 focus:outline-none"
              />
            </div>

            <div className="mt-2.5 flex gap-1">
              {(
                [
                  ['trending', 'Trending'],
                  ['new', 'New'],
                  ['stocks', 'Stocks'],
                ] as [ListTab, string][]
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  onClick={() => {
                    setListTab(k);
                    setSearchQ('');
                    setSearchResults(null);
                  }}
                  className={`flex-1 rounded-lg py-1.5 text-xs font-semibold transition ${
                    listTab === k && searchResults === null
                      ? 'text-[#04110b]'
                      : 'bg-[#111720] text-slate-400 hover:text-white'
                  }`}
                  style={
                    listTab === k && searchResults === null
                      ? { backgroundColor: accent }
                      : undefined
                  }
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="max-h-[620px] divide-y divide-[#131a23] overflow-y-auto">
            {loadingTokens ? (
              <div className="p-6 text-center text-xs text-slate-400">
                Loading live Solana tokens...
              </div>
            ) : visibleTokens.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No matching tokens found.
              </div>
            ) : (
              visibleTokens.slice(0, 60).map((t) => {
                const selected = t.mint === selectedMint;
                const ch = t.change24h ?? 0;
                return (
                  <button
                    key={t.mint}
                    onClick={() => setSelectedMint(t.mint)}
                    className={`flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition ${
                      selected
                        ? 'bg-emerald-500/10'
                        : 'hover:bg-[#101620]'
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
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-bold text-white">
                            {t.symbol}
                          </span>
                          {t.stock && (
                            <span className="rounded bg-sky-500/15 px-1 text-[9px] font-semibold text-sky-300">
                              STOCK
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[11px] text-slate-500">
                          MC {fmtUsd(t.mcap)} · Vol {fmtUsd(t.volume24h)}
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0 text-right font-mono">
                      <div className="text-xs font-semibold text-white">
                        {fmtPrice(t.price)}
                      </div>
                      <div
                        className={`text-[11px] ${
                          ch >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {ch >= 0 ? '+' : ''}
                        {ch.toFixed(2)}%
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* CENTER + RIGHT: Chart, Forensics & Swap Panel */}
        <div className="space-y-4 xl:col-span-8">
          {/* Selected Token Stats + Candlestick Chart */}
          <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                {tokenDetail?.logo && (
                  <img
                    src={tokenDetail.logo}
                    alt={tokenDetail.symbol}
                    className="size-9 rounded-full bg-slate-800"
                  />
                )}
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-base font-bold text-white">
                      {tokenDetail?.symbol || 'Select token'}
                    </span>
                    <span className="text-xs text-slate-400">
                      {tokenDetail?.name}
                    </span>
                    {tokenDetail?.mintRevoked && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                        MINT REVOKED
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-[11px] text-slate-500">
                    {selectedMint}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 font-mono text-xs">
                <div>
                  <div className="text-[10px] uppercase text-slate-500">Price</div>
                  <div className="font-bold text-white">{fmtPrice(tokenDetail?.price)}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-500">Mkt Cap</div>
                  <div className="text-slate-200">{fmtUsd(tokenDetail?.mcap)}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-500">24h Vol</div>
                  <div className="text-slate-200">{fmtUsd(tokenDetail?.volume24h)}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-500">Holders</div>
                  <div className="text-slate-200">
                    {tokenDetail?.holders?.toLocaleString() ?? '—'}
                  </div>
                </div>
              </div>
            </div>

            {/* Timeframe Selector */}
            <div className="mt-3 flex items-center justify-between border-t border-[#151d28] pt-3">
              <div className="flex gap-1">
                {(['1m', '5m', '15m', '1h', '4h', '1D'] as Timeframe[]).map((t) => (
                  <button
                    key={t}
                    onClick={() => setTf(t)}
                    className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-semibold ${
                      tf === t
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <button
                onClick={runLiquidityProbe}
                className="inline-flex items-center gap-1 rounded-lg border border-[#223041] bg-[#111822] px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-[#172231]"
              >
                <TrendingUp className="size-3.5" />
                Probe $10 / $100 / $1K Depth
              </button>
            </div>

            <div className="mt-2 min-h-[310px] w-full overflow-hidden rounded-xl border border-[#141c26] bg-[#090d13]">
              {loadingDetail && candles.length === 0 ? (
                <div className="flex h-[310px] items-center justify-center text-xs text-slate-500">
                  Loading OHLCV chart...
                </div>
              ) : candles.length === 0 ? (
                <div className="flex h-[310px] items-center justify-center text-xs text-slate-500">
                  No candle history returned for this timeframe.
                </div>
              ) : (
                <div ref={chartContainerRef} className="w-full" />
              )}
            </div>

            {probes.length > 0 && (
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                {probes.map((p) => (
                  <div
                    key={p.usd}
                    className="rounded-xl border border-[#1a2432] bg-[#080c12] p-2.5 font-mono text-[11px]"
                  >
                    <div className="text-slate-400">Buy ${p.usd} USDC Probe</div>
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

          {/* Swap + Auto-Harvest AND Forensics (Holders + Latest Trades) */}
          <div className="grid gap-4 lg:grid-cols-12">
            {/* Swap & Auto-Harvest Panel */}
            <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-4 lg:col-span-6">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-white">Trade &amp; Alpha Harvester</span>
                <div className="flex rounded-lg border border-[#1f2937] bg-[#06090e] p-0.5">
                  <button
                    onClick={() => {
                      setSide('buy');
                      setQuote(null);
                    }}
                    className={`rounded-md px-3 py-1 text-xs font-semibold ${
                      side === 'buy' ? 'bg-emerald-500 text-[#04110b]' : 'text-slate-400'
                    }`}
                  >
                    Buy
                  </button>
                  <button
                    onClick={() => {
                      setSide('sell');
                      setQuote(null);
                    }}
                    className={`rounded-md px-3 py-1 text-xs font-semibold ${
                      side === 'sell' ? 'bg-rose-500 text-white' : 'text-slate-400'
                    }`}
                  >
                    Sell
                  </button>
                </div>
              </div>

              <div className="mt-3 space-y-3">
                {side === 'buy' ? (
                  <div>
                    <label className="text-[11px] font-medium text-slate-400">
                      Spend USDC on Solana ($1 – $10,000)
                    </label>
                    <div className="mt-1 flex gap-2">
                      <input
                        type="number"
                        value={usdInput}
                        onChange={(e) => setUsdInput(e.target.value)}
                        className="w-full rounded-xl border border-[#1f2937] bg-[#06090e] px-3 py-2 font-mono text-sm text-white focus:border-emerald-500/60 focus:outline-none"
                      />
                      {[10, 25, 100].map((v) => (
                        <button
                          key={v}
                          onClick={() => setUsdInput(String(v))}
                          className="rounded-xl border border-[#1f2937] bg-[#111722] px-2.5 text-xs font-mono text-slate-300 hover:text-white"
                        >
                          ${v}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="text-[11px] font-medium text-slate-400">
                      Sell {tokenDetail?.symbol || 'Token'} Amount (payout in USDC)
                    </label>
                    <input
                      type="number"
                      value={tokenSellInput}
                      onChange={(e) => setTokenSellInput(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[#1f2937] bg-[#06090e] px-3 py-2 font-mono text-sm text-white focus:border-emerald-500/60 focus:outline-none"
                    />
                  </div>
                )}

                {/* Never-Sell Auto-Harvest Profit -> Virtual Card Toggle */}
                <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                      <Sparkles className="size-3.5" />
                      Never-Sell Profit Harvest → Virtual Card
                    </div>
                    <input
                      type="checkbox"
                      checked={harvestEnabled}
                      onChange={(e) => setHarvestEnabled(e.target.checked)}
                      className="size-4 accent-emerald-400"
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">
                    Keep {100 - harvestPct}% in your Principal Vault, route {harvestPct}% of realized
                    profit straight to a Vibed Virtual Card top-up.
                  </p>
                  <input
                    type="range"
                    min={10}
                    max={70}
                    step={5}
                    value={harvestPct}
                    onChange={(e) => setHarvestPct(Number(e.target.value))}
                    className="mt-2 w-full accent-emerald-400"
                  />
                </div>

                {/* Live Quote Display */}
                <div className="flex gap-2">
                  <button
                    onClick={fetchQuote}
                    disabled={quoting || !selectedMint}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#243244] bg-[#111822] py-2.5 text-xs font-semibold text-white hover:bg-[#172130] disabled:opacity-50"
                  >
                    <ArrowDownUp className="size-3.5" />
                    {quoting ? 'Quoting...' : 'Get Live Quote'}
                  </button>
                  <button
                    onClick={executeSwap}
                    disabled={executing || !selectedMint}
                    className="flex-1 rounded-xl py-2.5 text-xs font-bold text-[#04110b] transition hover:opacity-90 disabled:opacity-50"
                    style={{ backgroundColor: side === 'buy' ? accent : '#fb7185' }}
                  >
                    {executing
                      ? 'Signing...'
                      : solanaWallet
                      ? `${side === 'buy' ? 'Buy' : 'Sell'} via Wallet`
                      : 'Connect & Trade'}
                  </button>
                </div>

                {quote && (
                  <div className="rounded-xl border border-[#1d2836] bg-[#070a10] p-3 font-mono text-xs space-y-1">
                    <div className="flex justify-between">
                      <span className="text-slate-400">Estimated Output</span>
                      <span className="font-bold text-emerald-300">{formattedOut}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Total Fee (incl. Denpay)</span>
                      <span className="text-slate-200">${feeUsd} USDC</span>
                    </div>
                    {quote.route && quote.route.length > 0 && (
                      <div className="flex justify-between">
                        <span className="text-slate-400">DEX Route</span>
                        <span className="text-sky-300">{quote.route.join(' → ')}</span>
                      </div>
                    )}
                  </div>
                )}

                {/* Sandbox / Demo Harvest Trigger */}
                <button
                  onClick={() => triggerHarvest(100)}
                  disabled={harvesting || !tokenDetail}
                  className="w-full rounded-xl border border-emerald-500/30 bg-emerald-500/10 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                >
                  {harvesting
                    ? 'Creating Vibed Checkout...'
                    : `Simulate $100 Realized ${tokenDetail?.symbol || ''} Profit → Route $${harvestPct} to Virtual Card`}
                </button>

                {tradeErr && (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-200">
                    {tradeErr}
                  </div>
                )}

                {txSignature && (
                  <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
                    <span className="flex items-center gap-1.5 font-semibold">
                      <CheckCircle2 className="size-4" /> Confirmed on Solana!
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
                  <div className="rounded-xl border border-emerald-500/30 bg-[#08130e] p-3 text-xs">
                    <div className="font-semibold text-emerald-300">
                      Alpha Harvest Checkout Created!
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-slate-300">
                      Vault Retained: ${harvestResult.allocation.retained_principal_usd} · To Virtual
                      Card: ${harvestResult.allocation.allocated_to_card_usd}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-slate-400">
                      Vibed Payment ID: {harvestResult.payment.id} · Pay{' '}
                      {harvestResult.payment.pay_amount} USDC
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Forensics: Top Holders + Latest Trades */}
            <div className="space-y-4 lg:col-span-6">
              {/* Top Holders Concentration Risk */}
              <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
                    Top Holders Forensics
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                      top10Pct > 50
                        ? 'bg-rose-500/15 text-rose-300'
                        : top10Pct > 30
                        ? 'bg-amber-500/15 text-amber-300'
                        : 'bg-emerald-500/15 text-emerald-300'
                    }`}
                  >
                    <ShieldAlert className="size-3" />
                    Top 10: {top10Pct.toFixed(1)}%
                  </span>
                </div>
                <div className="mt-2.5 max-h-[150px] space-y-1.5 overflow-y-auto font-mono text-[11px]">
                  {holders.length === 0 ? (
                    <div className="text-slate-500">No holder data available.</div>
                  ) : (
                    holders.slice(0, 8).map((h, i) => (
                      <div key={h.wallet + i} className="flex items-center justify-between">
                        <span className="text-slate-400">
                          #{i + 1} {h.wallet.slice(0, 5)}…{h.wallet.slice(-4)}
                        </span>
                        <span className="text-slate-200">{(h.pct ?? 0).toFixed(2)}%</span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Latest Trades Tape */}
              <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-4">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  Latest On-Chain Trades
                </div>
                <div className="mt-2.5 max-h-[180px] space-y-1.5 overflow-y-auto font-mono text-[11px]">
                  {trades.length === 0 ? (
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
                          tx ↗
                        </a>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
