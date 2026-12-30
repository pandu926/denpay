import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import gsap from 'gsap';
import { ArrowRight, ArrowUpRight, Check, Command, Search } from 'lucide-react';
import { TelemetryEvent, apiRequest } from '../lib/api';
import { TabKey } from './Navbar';
import { ThreeVirtualCard } from './ThreeVirtualCard';

interface AutopilotOSViewProps {
  accent: string;
  vaultData: any;
  cards: any[];
  telemetryEvents: TelemetryEvent[];
  onRefreshAll: () => Promise<void>;
  onNavigate: (tab: TabKey) => void;
}

interface CommandResult {
  headline: string;
  detail: string;
  metrics: { label: string; value: string }[];
  tone: 'ok' | 'frozen' | 'error';
  latencyMs: number;
}

const SAMPLE_WALLET = 'vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg';

export const AutopilotOSView: React.FC<AutopilotOSViewProps> = ({
  accent,
  vaultData,
  cards,
  onRefreshAll,
  onNavigate,
}) => {
  const [cmdInput, setCmdInput] = useState('');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<CommandResult | null>(null);
  const [activeStep, setActiveStep] = useState(0);
  const [cardPulse, setCardPulse] = useState(0);
  const [tourCardId, setTourCardId] = useState<string | null>(null);
  const [toggling, setToggling] = useState<string | null>(null);

  const [walletAddr, setWalletAddr] = useState(SAMPLE_WALLET);
  const [walletRes, setWalletRes] = useState<any>(null);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const flowBarRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!rootRef.current) return;
    const ctx = gsap.context(() => {
      gsap.from('.hero-reveal', {
        y: 16,
        opacity: 0,
        duration: 0.65,
        stagger: 0.07,
        ease: 'power3.out',
      });
    }, rootRef);
    return () => ctx.revert();
  }, []);

  useEffect(() => {
    if (!flowBarRef.current) return;
    const tw = gsap.fromTo(
      flowBarRef.current,
      { xPercent: -20 },
      { xPercent: 110, duration: 2.8, repeat: -1, ease: 'none' }
    );
    return () => {
      tw.kill();
    };
  }, []);

  const profile = vaultData?.profile;
  const shield = vaultData?.shield;
  const primaryCard = cards[0] || null;
  const principalUsd = Number(profile?.principal_floor_usd ?? 1000);
  const cardBalanceUsd = Number(primaryCard?.balance_usd ?? 0);
  const dcaUsd = Number(vaultData?.dca_accumulated_usd ?? 0);
  const isFrozen = Boolean(primaryCard?.frozen || profile?.risk_state === 'circuit_open');
  const yieldProjections: any[] =
    walletRes?.yield_projections || vaultData?.yield_projections || [];

  const runCommand = async (raw: string) => {
    const text = raw.trim();
    if (!text) return;
    setCmdInput(text);
    setRunning(true);
    const t0 = performance.now();
    const low = text.toLowerCase();

    try {
      if (low.includes('crash') || low.includes('freeze')) {
        setActiveStep(3);
        const res = await apiRequest<any>('/api/vault/simulate-crash', {
          method: 'POST',
          body: JSON.stringify({ shock_pct: -0.25, scenario_name: 'Solana -25% Crash Test' }),
        });
        const cid = tourCardId || primaryCard?.vibed_card_id;
        let decline = 'Issue a virtual card first to see follow-up transactions automatically declined.';
        if (cid) {
          const sp = await apiRequest<any>(`/api/sandbox/cards/${cid}/spend`, {
            method: 'POST',
            body: JSON.stringify({ amount_usd: 25, merchant: 'LUXURY WATCH CO' }),
          });
          if (sp.blocked_by_circuit_breaker) {
            decline = 'Follow-up $25.00 charge was automatically declined.';
          }
        }
        await onRefreshAll();
        setCardPulse((p) => p + 1);
        setResult({
          headline: 'Crash Shield engaged — virtual card paused',
          detail: `${res.evaluation.reason}. ${decline}`,
          metrics: [
            { label: 'State', value: 'AUTO-PAUSED' },
            { label: 'Health', value: `${res.evaluation.health_score}/100` },
            { label: 'Paused Cards', value: `${res.frozen_vibed_cards?.length || 0}` },
          ],
          tone: 'frozen',
          latencyMs: Math.round(performance.now() - t0),
        });
        return;
      }

      if (low.includes('resume') || low.includes('unfreeze') || low.includes('recover')) {
        setActiveStep(4);
        const res = await apiRequest<any>('/api/vault/recover', { method: 'POST' });
        await onRefreshAll();
        setCardPulse((p) => p + 1);
        setResult({
          headline: 'Market stabilized — virtual card active again',
          detail: 'Circuit breaker cleared and spending access restored via Vibed API.',
          metrics: [
            { label: 'State', value: 'ACTIVE' },
            { label: 'Resumed', value: `${res.unfrozen_vibed_cards?.length || 0}` },
            { label: 'Equity', value: `$${Number(res.restored_equity_usd).toFixed(2)}` },
          ],
          tone: 'ok',
          latencyMs: Math.round(performance.now() - t0),
        });
        return;
      }

      if (low.includes('issue') || low.includes('create card') || low.includes('mint')) {
        setActiveStep(4);
        const m = low.match(/\$?(\d+(?:\.\d+)?)/);
        const amt = m ? Math.max(10, Math.min(500, parseFloat(m[1]))) : 50;
        const res = await apiRequest<any>('/api/cards/issue', {
          method: 'POST',
          body: JSON.stringify({
            card_type: 'online',
            label: 'DenPay Titanium Card',
            first_topup_usd: amt,
          }),
        });
        setTourCardId(res.vibed_card_id);
        await onRefreshAll();
        setCardPulse((p) => p + 1);
        setResult({
          headline: `Virtual card issued with $${amt.toFixed(2)}`,
          detail: 'Issued through Vibed Cards API with server-side idempotency protection.',
          metrics: [
            { label: 'Card ID', value: res.vibed_card_id },
            { label: 'Balance', value: `$${amt.toFixed(2)}` },
            { label: 'Vibed API', value: `${res.meta?.latency_ms ?? 0}ms` },
          ],
          tone: 'ok',
          latencyMs: Math.round(performance.now() - t0),
        });
        return;
      }

      if (low.includes('spend') || low.includes('charge') || low.includes('coffee') || low.includes('starbucks')) {
        setActiveStep(5);
        let cid = tourCardId || primaryCard?.vibed_card_id;
        if (!cid) {
          const issued = await apiRequest<any>('/api/cards/issue', {
            method: 'POST',
            body: JSON.stringify({ card_type: 'online', label: 'DenPay Virtual Card', first_topup_usd: 50 }),
          });
          cid = issued.vibed_card_id;
          setTourCardId(cid);
        }
        const m = low.match(/\$?(\d+(?:\.\d+)?)/);
        const amt = m ? parseFloat(m[1]) : 18.4;
        const sp = await apiRequest<any>(`/api/sandbox/cards/${cid}/spend`, {
          method: 'POST',
          body: JSON.stringify({ amount_usd: amt, merchant: 'BLUE BOTTLE COFFEE' }),
        });
        await onRefreshAll();
        setCardPulse((p) => p + 1);
        setResult({
          headline: sp.blocked_by_circuit_breaker
            ? `Blocked $${amt.toFixed(2)} on paused virtual card`
            : `Approved $${amt.toFixed(2)} — auto-saved +$${sp.dca_accrual?.total_added_usd ?? '0.97'} into SOL`,
          detail: sp.blocked_by_circuit_breaker
            ? 'Crash Shield prevented spending while market protection is engaged.'
            : 'Round-up + 2% cashback queued for automatic Solana accumulation.',
          metrics: [
            { label: 'Status', value: sp.effective_outcome.toUpperCase() },
            { label: 'Auto-Saved', value: `+$${sp.dca_accrual?.total_added_usd ?? '0.00'}` },
            { label: 'DCA Queue', value: `$${sp.dca_accrual?.new_accumulated_usd ?? dcaUsd.toFixed(2)}` },
          ],
          tone: sp.blocked_by_circuit_breaker ? 'frozen' : 'ok',
          latencyMs: Math.round(performance.now() - t0),
        });
        return;
      }

      if (low.includes('wallet') || low.includes('audit') || low.includes('inspect') || low.includes('yield')) {
        setActiveStep(2);
        const b58 = text.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/);
        const target = b58 ? b58[0] : walletAddr || SAMPLE_WALLET;
        setWalletAddr(target);
        const res = await apiRequest<any>('/api/vault/sync-wallet', {
          method: 'POST',
          body: JSON.stringify({ wallet_address: target, apply_to_vault: false }),
        });
        setWalletRes(res);
        setResult({
          headline: `Solana wallet synced at slot #${res.solana_slot?.toLocaleString()}`,
          detail: `Computed live realized volatility from ${res.risk_telemetry?.candle_count || 0} hourly OHLCV candles via Alchemy RPC + Vibed Terminal.`,
          metrics: [
            { label: 'Equity', value: `$${Number(res.total_equity_usd).toLocaleString()}` },
            { label: '24h Volatility', value: `${(Number(res.risk_telemetry?.realized_volatility_pct || 0) * 100).toFixed(1)}%` },
            { label: 'Safe-Spend', value: `$${Number(res.shield?.safe_spend_ceiling_usd || 0).toFixed(2)}` },
          ],
          tone: 'ok',
          latencyMs: Math.round(performance.now() - t0),
        });
        return;
      }

      // Cross-chain route
      setActiveStep(1);
      const m = low.match(/\$?(\d+(?:\.\d+)?)/);
      const amt = m ? Math.max(10, parseFloat(m[1])) : 100;
      const chainId = low.includes('arb') ? 42161 : low.includes('eth') ? 1 : low.includes('pol') ? 137 : 8453;
      const res = await apiRequest<any>('/api/bridge/quote', {
        method: 'POST',
        body: JSON.stringify({ source_chain_id: chainId, amount_usd: amt }),
      });
      const best = res.routes?.[0];
      setResult({
        headline: best
          ? `Fastest route: ${best.provider} in ~${best.eta_seconds}s`
          : 'Cross-chain routes quoted',
        detail: `Compared ${res.live_solver_count} live solvers (Relay, LI.FI, deBridge) delivering exact Solana USDC.`,
        metrics: [
          { label: 'Solver', value: best?.provider || 'Relay' },
          { label: 'Solana USDC', value: `$${best?.expected_usdc_out ?? amt}` },
          { label: 'Fee · ETA', value: `$${best?.total_fee_usd ?? '0.40'} · ${best?.eta_seconds ?? 12}s` },
        ],
        tone: 'ok',
        latencyMs: Math.round(performance.now() - t0),
      });
    } catch (e: any) {
      setResult({
        headline: 'Execution failed',
        detail: e?.message || 'Unable to process request.',
        metrics: [],
        tone: 'error',
        latencyMs: Math.round(performance.now() - t0),
      });
    } finally {
      setRunning(false);
    }
  };

  const toggleRule = async (field: 'auto_freeze_enabled' | 'spend_dca_roundup_enabled', val: boolean) => {
    setToggling(field);
    try {
      await apiRequest('/api/vault/config', {
        method: 'PUT',
        body: JSON.stringify({ [field]: val }),
      });
      await onRefreshAll();
    } finally {
      setToggling(null);
    }
  };

  const prompts = [
    { label: 'Bridge $100 from Base', cmd: 'Bridge $100 from Base to Solana' },
    { label: 'Issue $50 card', cmd: 'Issue $50 virtual card' },
    { label: 'Spend $18.40', cmd: 'Spend $18.40 at coffee shop' },
    { label: 'Simulate -25% crash', cmd: 'Simulate -25% market crash' },
    { label: 'Resume card', cmd: 'Resume virtual card' },
    { label: 'Audit wallet', cmd: `Audit wallet ${SAMPLE_WALLET}` },
  ];

  const pipeline = [
    { num: '01', name: 'Any Chain', val: '6 EVM → SOL', note: 'Relay · LI.FI · deBridge', tab: 'bridge' as TabKey },
    { num: '02', name: 'Principal Lock', val: `$${principalUsd.toLocaleString()}`, note: 'Never liquidated', tab: 'vault' as TabKey },
    { num: '03', name: 'Crash Shield', val: isFrozen ? 'Paused' : 'Armed', note: 'Live 1h OHLCV guard', tab: 'vault' as TabKey },
    { num: '04', name: 'Virtual Card', val: `$${cardBalanceUsd.toFixed(2)}`, note: 'Apple Pay · G Pay', tab: 'vault' as TabKey },
    { num: '05', name: 'Spend-to-SOL', val: `+$${dcaUsd.toFixed(2)}`, note: 'Round-up auto-buy', tab: 'terminal' as TabKey },
  ];

  return (
    <div ref={rootRef} className="space-y-16 pb-10">
      {/* 1. OPEN EDITORIAL HERO (NO BOX SOUP, ZERO MOBILE OVERFLOW) */}
      <section className="grid items-center gap-10 pt-4 lg:grid-cols-12 lg:pt-8">
        <div className="min-w-0 space-y-6 lg:col-span-6">
          <div className="hero-reveal inline-flex items-center gap-2 text-xs font-medium text-[#8e929b]">
            <span className="size-1.5 rounded-full" style={{ backgroundColor: accent }} />
            Autonomous Never-Sell Money OS on Solana
          </div>

          <h1 className="hero-reveal text-[34px] font-semibold leading-[1.06] tracking-[-0.035em] text-white sm:text-5xl lg:text-[54px]">
            Never sell your crypto.
            <span className="block text-[#8e929b]">Spend only your alpha.</span>
          </h1>

          <p className="hero-reveal max-w-lg text-[14px] leading-relaxed text-[#8e929b] sm:text-[15px]">
            Keep your principal locked on Solana. DenPay bridges liquidity from any chain, streams
            trading profits into an Apple Pay virtual card, recycles every purchase back into SOL,
            and pauses spending automatically if markets crash.
          </p>

          {/* Clean Monochrome Command Bar (Zero Emojis) */}
          <div className="hero-reveal space-y-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                runCommand(cmdInput);
              }}
              className="flex min-w-0 items-center gap-2 rounded-xl border border-white/[0.12] bg-[#0a0b0e] p-1.5 transition focus-within:border-white/30"
            >
              <Command className="ml-2.5 size-4 shrink-0 text-[#737882]" />
              <input
                value={cmdInput}
                onChange={(e) => setCmdInput(e.target.value)}
                placeholder='Try "Issue $50 card" or "Simulate -25% crash"...'
                className="min-w-0 flex-1 bg-transparent py-1.5 text-xs text-white placeholder-[#5c606a] focus:outline-none sm:text-[13px]"
              />
              <button
                type="submit"
                disabled={running || !cmdInput.trim()}
                className="shrink-0 rounded-lg px-3.5 py-2 text-xs font-semibold text-[#050507] transition hover:opacity-90 disabled:opacity-40"
                style={{ backgroundColor: accent }}
              >
                {running ? 'Running' : 'Run'}
              </button>
            </form>

            <div className="flex flex-wrap gap-1.5">
              {prompts.map((p) => (
                <button
                  key={p.label}
                  disabled={running}
                  onClick={() => runCommand(p.cmd)}
                  className="rounded-md border border-white/[0.08] bg-white/[0.02] px-2.5 py-1 text-[11px] font-medium text-[#a1a6b0] transition hover:border-white/20 hover:bg-white/[0.06] hover:text-white disabled:opacity-40"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Live Execution Response */}
          <AnimatePresence mode="wait">
            {result && (
              <motion.div
                key={result.headline + result.latencyMs}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className={`rounded-xl border p-4 ${
                  result.tone === 'frozen'
                    ? 'border-sky-400/30 bg-sky-500/[0.06]'
                    : result.tone === 'error'
                    ? 'border-rose-500/30 bg-rose-500/[0.06]'
                    : 'border-white/[0.12] bg-[#0a0b0e]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <Check
                      className={`size-3.5 shrink-0 ${
                        result.tone === 'frozen' ? 'text-sky-400' : 'text-emerald-400'
                      }`}
                    />
                    <span>{result.headline}</span>
                  </div>
                  <span className="shrink-0 font-mono text-[10px] text-[#737882]">
                    {result.latencyMs}ms
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#8e929b]">{result.detail}</p>
                {result.metrics.length > 0 && (
                  <div className="mt-3 grid grid-cols-3 gap-2 border-t border-white/[0.06] pt-3 font-mono">
                    {result.metrics.map((m) => (
                      <div key={m.label} className="min-w-0">
                        <div className="text-[10px] text-[#5c606a]">{m.label}</div>
                        <div className="truncate text-xs font-semibold text-white">{m.value}</div>
                      </div>
                    ))}
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Right: Clean Physical 3D Rounded Titanium Card (Zero Overlay Captions) */}
        <div className="hero-reveal flex min-w-0 flex-col items-center lg:col-span-6">
          <ThreeVirtualCard
            balanceUsd={cardBalanceUsd}
            last4={primaryCard?.last4 || '4829'}
            frozen={isFrozen}
            statusLabel={
              isFrozen ? 'AUTO-PAUSED' : primaryCard ? 'ACTIVE' : 'VIRTUAL'
            }
            pulseCounter={cardPulse}
            accent={accent}
          />
          <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
            <button
              onClick={() => onNavigate('terminal')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#f5f5f7] px-4 py-2 text-xs font-semibold text-[#050507] transition hover:bg-white"
            >
              Open Trading Terminal <ArrowRight className="size-3.5" />
            </button>
            <button
              onClick={() => onNavigate('bridge')}
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] px-4 py-2 text-xs font-medium text-[#d4d8e0] transition hover:border-white/25 hover:text-white"
            >
              Fund from Any Chain <ArrowUpRight className="size-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* 2. EDITORIAL HORIZONTAL PIPELINE (HAIRLINES, NO CARD SOUP) */}
      <section className="border-t border-white/[0.08] pt-10">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-white">
              Autonomous money flow
            </h2>
            <p className="mt-0.5 text-xs text-[#8e929b]">
              Five linked stages executing on Rust, Solana mainnet, and Vibed white-labels.
            </p>
          </div>
        </div>

        {/* Minimal GSAP pulse line */}
        <div className="relative mt-6 h-px w-full overflow-hidden bg-white/[0.08]">
          <div
            ref={flowBarRef}
            className="h-full w-32"
            style={{
              background: isFrozen
                ? 'linear-gradient(90deg, transparent, #38bdf8, transparent)'
                : 'linear-gradient(90deg, transparent, #22d39a, transparent)',
            }}
          />
        </div>

        <div className="grid divide-y divide-white/[0.06] sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-5 lg:divide-x">
          {pipeline.map((p, idx) => {
            const lit = activeStep === idx + 1;
            return (
              <button
                key={p.num}
                onClick={() => onNavigate(p.tab)}
                className={`group min-w-0 py-5 text-left transition sm:px-4 first:sm:pl-0 last:sm:pr-0 ${
                  lit ? 'bg-white/[0.03]' : 'hover:bg-white/[0.02]'
                }`}
              >
                <div className="flex items-center justify-between font-mono text-[11px] text-[#5c606a]">
                  <span>{p.num}</span>
                  <ArrowUpRight className="size-3.5 opacity-0 transition group-hover:opacity-100" />
                </div>
                <div className="mt-2 text-xs font-medium text-[#8e929b]">{p.name}</div>
                <div className="mt-1 font-mono text-base font-semibold text-white">{p.val}</div>
                <div className="mt-1 text-[11px] text-[#5c606a]">{p.note}</div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 3. PROGRAMMABLE AUTOPILOT RULES (LINEAR / APPLE SETTINGS LIST) */}
      <section className="grid gap-10 border-t border-white/[0.08] pt-10 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-4">
          <h2 className="text-lg font-semibold tracking-tight text-white">
            Programmable rules
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-[#8e929b]">
            Define once how profits, spending, and market drawdowns behave. Enforced server-side
            with exact decimal precision.
          </p>
          <button
            onClick={() => onNavigate('vault')}
            className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-white hover:text-emerald-300"
          >
            Edit thresholds &amp; token mint <ArrowRight className="size-3.5" />
          </button>
        </div>

        <div className="surface-panel min-w-0 divide-y divide-white/[0.06] rounded-xl lg:col-span-8">
          <div className="flex items-center justify-between gap-4 px-5 py-4">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white">Profit-to-card split</div>
              <div className="mt-0.5 text-xs text-[#8e929b]">
                Above ${principalUsd.toLocaleString()} principal, route{' '}
                {Math.round(Number(profile?.harvest_split_to_card_pct ?? 0.35) * 100)}% of realized
                alpha to your virtual card.
              </div>
            </div>
            <button
              onClick={() => onNavigate('terminal')}
              className="shrink-0 font-mono text-[11px] text-emerald-400 hover:underline"
            >
              Trade →
            </button>
          </div>

          <div className="flex items-center justify-between gap-4 px-5 py-4">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white">Autonomous crash shield</div>
              <div className="mt-0.5 text-xs text-[#8e929b]">
                If SOL drops ≥12% in 1h or drawdown reaches{' '}
                {Math.round(Number(profile?.max_drawdown_pct ?? 0.15) * 100)}%, auto-pause card and
                alert Telegram.
              </div>
            </div>
            <button
              disabled={toggling !== null}
              onClick={() => toggleRule('auto_freeze_enabled', !profile?.auto_freeze_enabled)}
              className={`relative h-5 w-9 shrink-0 rounded-full transition ${
                profile?.auto_freeze_enabled ? 'bg-emerald-500' : 'bg-white/15'
              }`}
            >
              <span
                className={`absolute top-0.5 block size-4 rounded-full bg-white transition ${
                  profile?.auto_freeze_enabled ? 'left-[18px]' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between gap-4 px-5 py-4">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white">Spend-to-SOL round-ups</div>
              <div className="mt-0.5 text-xs text-[#8e929b]">
                Round up every purchase to $1 + {Math.round(Number(profile?.spend_dca_cashback_pct ?? 0.02) * 100)}%
                back into {profile?.dca_target_symbol || 'SOL'}.
              </div>
            </div>
            <button
              disabled={toggling !== null}
              onClick={() =>
                toggleRule('spend_dca_roundup_enabled', !profile?.spend_dca_roundup_enabled)
              }
              className={`relative h-5 w-9 shrink-0 rounded-full transition ${
                profile?.spend_dca_roundup_enabled ? 'bg-emerald-500' : 'bg-white/15'
              }`}
            >
              <span
                className={`absolute top-0.5 block size-4 rounded-full bg-white transition ${
                  profile?.spend_dca_roundup_enabled ? 'left-[18px]' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between gap-4 px-5 py-4">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white">Cross-chain auto-routing</div>
              <div className="mt-0.5 text-xs text-[#8e929b]">
                Compare Relay, LI.FI, and deBridge in parallel with +0.35% anti-underpaid buffer.
              </div>
            </div>
            <button
              onClick={() => onNavigate('bridge')}
              className="shrink-0 font-mono text-[11px] text-[#a1a6b0] hover:text-white"
            >
              Fund →
            </button>
          </div>
        </div>
      </section>

      {/* 4. REAL ON-CHAIN WALLET & SELF-REPAYING MONTHLY CARD BUDGET */}
      <section className="grid gap-10 border-t border-white/[0.08] pt-10 lg:grid-cols-12">
        <div className="min-w-0 space-y-4 lg:col-span-5">
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-white">
              Calculate your never-sell budget
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#8e929b]">
              Paste any Solana wallet to read live on-chain balances via Alchemy RPC, compute real
              hourly OHLCV volatility, and project monthly card spend funded purely by yield.
            </p>
          </div>

          <div className="flex min-w-0 gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 size-3.5 text-[#5c606a]" />
              <input
                value={walletAddr}
                onChange={(e) => setWalletAddr(e.target.value)}
                className="w-full min-w-0 rounded-lg border border-white/[0.1] bg-[#0a0b0e] py-2 pl-8 pr-3 font-mono text-xs text-white focus:border-white/25 focus:outline-none"
              />
            </div>
            <button
              onClick={() => runCommand(`Audit wallet ${walletAddr}`)}
              disabled={running}
              className="shrink-0 rounded-lg bg-[#f5f5f7] px-3.5 py-2 text-xs font-semibold text-[#050507] hover:bg-white"
            >
              Analyze
            </button>
          </div>

          <div className="flex items-center gap-6 pt-1 font-mono text-xs">
            <div>
              <div className="text-[10px] text-[#5c606a]">SAFE-SPEND CEILING</div>
              <div className="mt-0.5 text-base font-semibold text-white">
                ${Number(walletRes?.shield?.safe_spend_ceiling_usd ?? shield?.safe_spend_ceiling_usd ?? 0).toFixed(2)}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-[#5c606a]">LIVE VOLATILITY</div>
              <div className="mt-0.5 text-base font-semibold text-white">
                {(
                  Number(
                    walletRes?.risk_telemetry?.realized_volatility_pct ??
                      vaultData?.live_market_telemetry?.realized_volatility_pct ??
                      0.05
                  ) * 100
                ).toFixed(1)}
                %
              </div>
            </div>
          </div>
        </div>

        <div className="surface-panel min-w-0 divide-y divide-white/[0.06] rounded-xl lg:col-span-7">
          {yieldProjections.map((y) => (
            <div
              key={y.strategy}
              className="flex items-center justify-between gap-4 px-5 py-4"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white">{y.strategy}</div>
                <div className="mt-0.5 text-[11px] text-[#737882]">
                  {y.risk_tier} · ${Number(y.daily_card_spend_usd).toFixed(2)}/day · 0% principal
                  sold
                </div>
              </div>
              <div className="shrink-0 text-right font-mono">
                <div className="text-sm font-semibold text-emerald-400">
                  ${Number(y.monthly_card_spend_usd).toLocaleString()}/mo
                </div>
                <div className="text-[10px] text-[#737882]">{y.apy_pct}% APY</div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
