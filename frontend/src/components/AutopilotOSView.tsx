import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import gsap from 'gsap';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Command,
  CreditCard,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Zap,
} from 'lucide-react';
import { TelemetryEvent, apiRequest } from '../lib/api';
import { TabKey } from './Navbar';
import { ThreeVirtualCard } from './ThreeVirtualCard';
import { AutopilotPipeline } from './AutopilotPipeline';

interface AutopilotOSViewProps {
  accent: string;
  vaultData: any;
  cards: any[];
  telemetryEvents: TelemetryEvent[];
  onRefreshAll: () => Promise<void>;
  onNavigate: (tab: TabKey) => void;
}

interface CommandExecutionResult {
  intent: string;
  headline: string;
  summary: string;
  metrics: { label: string; value: string; tone?: 'emerald' | 'sky' | 'rose' | 'white' }[];
  status: 'ok' | 'alert' | 'error';
  latencyMs: number;
}

const SAMPLE_WALLET = 'vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg';

export const AutopilotOSView: React.FC<AutopilotOSViewProps> = ({
  accent,
  vaultData,
  cards,
  telemetryEvents,
  onRefreshAll,
  onNavigate,
}) => {
  const [commandInput, setCommandInput] = useState('');
  const [runningCmd, setRunningCmd] = useState(false);
  const [cmdResult, setCmdResult] = useState<CommandExecutionResult | null>(null);
  const [activeStage, setActiveStage] = useState<number>(0);
  const [cardPulse, setCardPulse] = useState<number>(0);
  const [tourCardId, setTourCardId] = useState<string | null>(null);
  const [togglingRule, setTogglingRule] = useState<string | null>(null);

  // Real Wallet Analyzer state
  const [walletInput, setWalletInput] = useState(SAMPLE_WALLET);
  const [walletRes, setWalletRes] = useState<any>(null);

  const heroRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!heroRef.current) return;
    const ctx = gsap.context(() => {
      gsap.from('.gsap-hero-stagger', {
        y: 22,
        opacity: 0,
        duration: 0.75,
        stagger: 0.08,
        ease: 'power3.out',
      });
    }, heroRef);
    return () => ctx.revert();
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

  // Natural-Language Zero-Knowledge Command Executor (routes to real Rust Axum + Solana + Vibed APIs!)
  const executeCommand = async (rawText: string) => {
    const text = rawText.trim();
    if (!text) return;
    setCommandInput(text);
    setRunningCmd(true);
    const t0 = performance.now();
    const lower = text.toLowerCase();

    try {
      // 1. Simulate Crash / Freeze / Shield test
      if (lower.includes('crash') || lower.includes('freeze') || lower.includes('beku')) {
        setActiveStage(3);
        const res = await apiRequest<any>('/api/vault/simulate-crash', {
          method: 'POST',
          body: JSON.stringify({ shock_pct: -0.25, scenario_name: 'Command OS -25% Crash Test' }),
        });
        const cid = tourCardId || primaryCard?.vibed_card_id;
        let declineNote = 'No active virtual card yet — run "Issue $50 virtual card" first to see auto-decline.';
        if (cid) {
          const sp = await apiRequest<any>(`/api/sandbox/cards/${cid}/spend`, {
            method: 'POST',
            body: JSON.stringify({ amount_usd: 25.0, merchant: 'LUXURY WATCH CO' }),
          });
          if (sp.blocked_by_circuit_breaker) {
            declineNote = 'Follow-up $25 charge at LUXURY WATCH CO was automatically DECLINED.';
          }
        }
        await onRefreshAll();
        setCardPulse((c) => c + 1);
        setCmdResult({
          intent: text,
          headline: 'Crash Shield Triggered — Virtual Card Auto-Paused',
          summary: `${res.evaluation.reason}. ${declineNote}`,
          metrics: [
            { label: 'Risk State', value: 'CIRCUIT OPEN', tone: 'rose' },
            { label: 'Health Score', value: `${res.evaluation.health_score}/100`, tone: 'rose' },
            { label: 'Frozen Cards', value: `${res.frozen_vibed_cards?.length || 0} via Vibed API`, tone: 'sky' },
          ],
          status: 'alert',
          latencyMs: Math.round(performance.now() - t0),
        });
        return;
      }

      // 2. Resume / Unfreeze / Recover
      if (lower.includes('resume') || lower.includes('unfreeze') || lower.includes('recover') || lower.includes('pulih')) {
        setActiveStage(4);
        const res = await apiRequest<any>('/api/vault/recover', { method: 'POST' });
        await onRefreshAll();
        setCardPulse((c) => c + 1);
        setCmdResult({
          intent: text,
          headline: 'Market Stabilized — Virtual Card Resumed',
          summary: 'Autonomous Crash Shield closed and virtual card spending capacity restored.',
          metrics: [
            { label: 'Risk State', value: 'HEALTHY', tone: 'emerald' },
            { label: 'Unfrozen Cards', value: `${res.unfrozen_vibed_cards?.length || 0}`, tone: 'emerald' },
            { label: 'Restored Equity', value: `$${Number(res.restored_equity_usd).toFixed(2)}`, tone: 'white' },
          ],
          status: 'ok',
          latencyMs: Math.round(performance.now() - t0),
        });
        return;
      }

      // 3. Issue Virtual Card
      if (lower.includes('issue') || lower.includes('create card') || lower.includes('buat kartu')) {
        setActiveStage(4);
        const amtMatch = lower.match(/\$?(\d+(?:\.\d+)?)/);
        const amt = amtMatch ? Math.max(10, Math.min(500, parseFloat(amtMatch[1]))) : 50;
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
        setCardPulse((c) => c + 1);
        setCmdResult({
          intent: text,
          headline: `Virtual Card Minted & Loaded with $${amt.toFixed(2)}`,
          summary: `Issued via Vibed Cards API with server-side Idempotency-Key. Watch the 3D Titanium Card balance update live!`,
          metrics: [
            { label: 'Vibed Card ID', value: res.vibed_card_id, tone: 'emerald' },
            { label: 'Loaded Balance', value: `$${amt.toFixed(2)}`, tone: 'white' },
            { label: 'API Latency', value: `${res.meta?.latency_ms ?? 0}ms`, tone: 'sky' },
          ],
          status: 'ok',
          latencyMs: Math.round(performance.now() - t0),
        });
        return;
      }

      // 4. Spend / Buy Coffee / Starbucks -> Trigger Spend-to-SOL Flywheel
      if (lower.includes('spend') || lower.includes('charge') || lower.includes('starbucks') || lower.includes('coffee') || lower.includes('beli') || lower.includes('jajan')) {
        setActiveStage(5);
        let cid = tourCardId || primaryCard?.vibed_card_id;
        if (!cid) {
          const issued = await apiRequest<any>('/api/cards/issue', {
            method: 'POST',
            body: JSON.stringify({ card_type: 'online', label: 'DenPay Virtual Card', first_topup_usd: 50 }),
          });
          cid = issued.vibed_card_id;
          setTourCardId(cid);
        }
        const amtMatch = lower.match(/\$?(\d+(?:\.\d+)?)/);
        const amt = amtMatch ? parseFloat(amtMatch[1]) : 18.4;
        const sp = await apiRequest<any>(`/api/sandbox/cards/${cid}/spend`, {
          method: 'POST',
          body: JSON.stringify({ amount_usd: amt, merchant: 'STARBUCKS COFFEE' }),
        });
        await onRefreshAll();
        setCardPulse((c) => c + 1);
        setCmdResult({
          intent: text,
          headline: sp.blocked_by_circuit_breaker
            ? `Charge Blocked by Crash Shield ($${amt.toFixed(2)})`
            : `Approved $${amt.toFixed(2)} → Auto-Saved +$${sp.dca_accrual?.total_added_usd ?? '0.97'} into SOL`,
          summary: sp.blocked_by_circuit_breaker
            ? 'Your virtual card is currently frozen by the Autonomous Crash Shield. Run "Resume my virtual card" first.'
            : 'Spend-to-SOL Reverse Flywheel captured round-up + 2% cashback and queued it for automatic Solana accumulation.',
          metrics: [
            { label: 'Outcome', value: sp.effective_outcome.toUpperCase(), tone: sp.blocked_by_circuit_breaker ? 'rose' : 'emerald' },
            { label: 'Auto-Saved to SOL', value: `+$${sp.dca_accrual?.total_added_usd ?? '0.00'}`, tone: 'emerald' },
            { label: 'Pending DCA Queue', value: `$${sp.dca_accrual?.new_accumulated_usd ?? dcaUsd.toFixed(2)}`, tone: 'sky' },
          ],
          status: sp.blocked_by_circuit_breaker ? 'alert' : 'ok',
          latencyMs: Math.round(performance.now() - t0),
        });
        return;
      }

      // 5. Inspect Solana Wallet / Yield / Forever Spend
      if (lower.includes('wallet') || lower.includes('yield') || lower.includes('inspect') || lower.includes('cek') || lower.includes('analyze')) {
        setActiveStage(2);
        const b58Match = text.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/);
        const target = b58Match ? b58Match[0] : walletInput || SAMPLE_WALLET;
        setWalletInput(target);
        const res = await apiRequest<any>('/api/vault/sync-wallet', {
          method: 'POST',
          body: JSON.stringify({ wallet_address: target, apply_to_vault: false }),
        });
        setWalletRes(res);
        setCmdResult({
          intent: text,
          headline: `Live On-Chain Solana Audit Complete (Slot #${res.solana_slot?.toLocaleString()})`,
          summary: `Fetched real SOL + SPL holdings via Alchemy RPC and computed realized volatility from ${res.risk_telemetry?.candle_count || 0} live 1h OHLCV candles.`,
          metrics: [
            { label: 'On-Chain Equity', value: `$${Number(res.total_equity_usd).toLocaleString()}`, tone: 'white' },
            { label: '24h OHLCV Volatility', value: `${(Number(res.risk_telemetry?.realized_volatility_pct || 0) * 100).toFixed(1)}%`, tone: 'sky' },
            { label: 'Safe-Spend Ceiling', value: `$${Number(res.shield?.safe_spend_ceiling_usd || 0).toFixed(2)}`, tone: 'emerald' },
          ],
          status: 'ok',
          latencyMs: Math.round(performance.now() - t0),
        });
        return;
      }

      // 6. Default / Cross-Chain Bridge Quote (Base / Arbitrum / Ethereum -> Solana Virtual Card)
      setActiveStage(1);
      const amtMatch = lower.match(/\$?(\d+(?:\.\d+)?)/);
      const amt = amtMatch ? Math.max(10, parseFloat(amtMatch[1])) : 100;
      const chainId = lower.includes('arb')
        ? 42161
        : lower.includes('eth')
        ? 1
        : lower.includes('pol')
        ? 137
        : lower.includes('op')
        ? 10
        : 8453;
      const res = await apiRequest<any>('/api/bridge/quote', {
        method: 'POST',
        body: JSON.stringify({ source_chain_id: chainId, amount_usd: amt }),
      });
      const best = res.routes?.[0];
      setCmdResult({
        intent: text,
        headline: best
          ? `Best Cross-Chain Route: ${best.provider} (~${best.eta_seconds}s)`
          : 'Cross-Chain Routes Computed',
        summary: `Queried Relay, LI.FI, and deBridge in parallel (${res.live_solver_count} live solvers) to deliver exact Solana USDC into DenPay.`,
        metrics: [
          { label: 'Best Solver', value: best?.provider || 'Relay', tone: 'emerald' },
          { label: 'Solana USDC Out', value: `$${best?.expected_usdc_out ?? amt}`, tone: 'white' },
          { label: 'Total Fee · ETA', value: `$${best?.total_fee_usd ?? '0.40'} · ~${best?.eta_seconds ?? 12}s`, tone: 'sky' },
        ],
        status: 'ok',
        latencyMs: Math.round(performance.now() - t0),
      });
    } catch (e: any) {
      setCmdResult({
        intent: text,
        headline: 'Command Execution Error',
        summary: e?.message || 'Unexpected error executing command.',
        metrics: [],
        status: 'error',
        latencyMs: Math.round(performance.now() - t0),
      });
    } finally {
      setRunningCmd(false);
    }
  };

  const toggleAutopilotRule = async (field: 'auto_freeze_enabled' | 'spend_dca_roundup_enabled', nextVal: boolean) => {
    setTogglingRule(field);
    try {
      await apiRequest('/api/vault/config', {
        method: 'PUT',
        body: JSON.stringify({ [field]: nextVal }),
      });
      await onRefreshAll();
    } finally {
      setTogglingRule(null);
    }
  };

  const quickCommands = [
    { label: '🌉 Fund $100 from Base → Card', cmd: 'Bridge $100 from Base to my virtual card' },
    { label: '💳 Issue $50 Virtual Card', cmd: 'Issue $50 virtual card' },
    { label: '☕ Spend $18.40 → Auto-Save SOL', cmd: 'Charge $18.40 at Starbucks coffee' },
    { label: '🛑 Test -25% Crash Auto-Freeze', cmd: 'Simulate -25% market crash and freeze card' },
    { label: '🔓 Resume Virtual Card', cmd: 'Market stabilized resume my virtual card' },
    { label: '🔍 Audit Live Solana Wallet', cmd: `Inspect wallet ${SAMPLE_WALLET}` },
  ];

  const autopilotRules = [
    {
      id: 'harvest',
      trigger: 'IF',
      condition: `Solana trade or portfolio profit > $${principalUsd.toLocaleString()} principal`,
      action: `Route ${Math.round(Number(profile?.harvest_split_to_card_pct ?? 0.35) * 100)}% of profit straight into DenPay Virtual Card`,
      active: true,
      badge: 'ALWAYS ON',
      onClick: () => onNavigate('terminal'),
      icon: <Sparkles className="size-4 text-emerald-400" />,
    },
    {
      id: 'crash_shield',
      trigger: 'IF',
      condition: `SOL drops ≥ 12%/1h or drawdown hits ${Math.round(Number(profile?.max_drawdown_pct ?? 0.15) * 100)}%`,
      action: 'Auto-Pause Virtual Card via Vibed API & push Telegram alert',
      active: Boolean(profile?.auto_freeze_enabled ?? true),
      badge: profile?.auto_freeze_enabled ? 'ARMED' : 'OFF',
      onToggle: () => toggleAutopilotRule('auto_freeze_enabled', !profile?.auto_freeze_enabled),
      icon: <ShieldAlert className="size-4 text-sky-400" />,
    },
    {
      id: 'spend_dca',
      trigger: 'ON',
      condition: 'Every approved Virtual Card purchase (Apple Pay / Online)',
      action: `Round up to $1 + ${Math.round(Number(profile?.spend_dca_cashback_pct ?? 0.02) * 100)}% cashback → Auto-Buy ${profile?.dca_target_symbol || 'SOL'}`,
      active: Boolean(profile?.spend_dca_roundup_enabled ?? true),
      badge: profile?.spend_dca_roundup_enabled ? 'ACTIVE' : 'OFF',
      onToggle: () => toggleAutopilotRule('spend_dca_roundup_enabled', !profile?.spend_dca_roundup_enabled),
      icon: <RefreshCw className="size-4 text-amber-300" />,
    },
    {
      id: 'cross_chain',
      trigger: 'WHEN',
      condition: 'Funding from Base, Arbitrum, Ethereum, Optimism, Polygon, or BNB',
      action: 'Auto-select fastest solver (Relay / LI.FI / deBridge) + 0.35% anti-underpaid shield',
      active: true,
      badge: '3 LIVE SOLVERS',
      onClick: () => onNavigate('bridge'),
      icon: <Zap className="size-4 text-emerald-300" />,
    },
  ];

  return (
    <div ref={heroRef} className="space-y-6">
      {/* SECTION 1: CINEMATIC STARTUP HERO + THREE.JS 3D TITANIUM VIRTUAL CARD + COMMAND OS BAR */}
      <section className="relative overflow-hidden rounded-3xl border border-[#192330] bg-[radial-gradient(ellipse_at_top_right,rgba(34,211,154,0.12),transparent_55%),radial-gradient(ellipse_at_bottom_left,rgba(56,189,248,0.08),transparent_50%),#080b10] p-6 sm:p-8 lg:p-10">
        <div className="grid items-center gap-8 lg:grid-cols-12">
          {/* Left: Bold Vision + Natural-Language Zero-Knowledge Command OS */}
          <div className="space-y-5 lg:col-span-7">
            <div className="gsap-hero-stagger inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1 font-mono text-[11px] font-semibold text-emerald-300">
              <ShieldCheck className="size-3.5" />
              AUTONOMOUS NEVER-SELL MONEY OS · BUILT ON SOLANA
            </div>

            <h1 className="gsap-hero-stagger text-3xl font-extrabold leading-[1.08] tracking-tight text-white sm:text-5xl">
              Never Sell Your Crypto.{' '}
              <span className="bg-gradient-to-r from-emerald-300 via-emerald-400 to-sky-300 bg-clip-text text-transparent">
                Spend Only Your Alpha.
              </span>
            </h1>

            <p className="gsap-hero-stagger max-w-xl text-sm leading-relaxed text-slate-300 sm:text-[15px]">
              DenPay turns your Solana portfolio into a <b>programmable money machine</b>. Keep
              your principal locked forever, route profits &amp; cross-chain liquidity straight into
              an <b>Apple Pay virtual card</b>, auto-save every purchase back into SOL, and freeze
              spending autonomously if the market crashes.
            </p>

            {/* ZERO-KNOWLEDGE COMMAND OS BAR */}
            <div className="gsap-hero-stagger space-y-2.5 pt-1">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  executeCommand(commandInput);
                }}
                className="flex items-center gap-2 rounded-2xl border border-emerald-500/35 bg-[#0b1017]/95 p-2 shadow-xl shadow-black/50 backdrop-blur-md focus-within:border-emerald-400"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300">
                  <Command className="size-4" />
                </span>
                <input
                  value={commandInput}
                  onChange={(e) => setCommandInput(e.target.value)}
                  placeholder='Tell DenPay what to do... e.g. "Fund $100 from Base" or "Simulate -25% crash"'
                  className="w-full bg-transparent text-xs text-white placeholder-slate-400 focus:outline-none sm:text-sm"
                />
                <button
                  type="submit"
                  disabled={runningCmd || !commandInput.trim()}
                  className="shrink-0 rounded-xl px-4 py-2 text-xs font-bold text-[#04110b] transition hover:opacity-90 disabled:opacity-40"
                  style={{ backgroundColor: accent }}
                >
                  {runningCmd ? 'Running...' : 'Execute'}
                </button>
              </form>

              {/* 1-Click Live Intent Chips */}
              <div className="flex flex-wrap gap-1.5">
                {quickCommands.map((qc) => (
                  <button
                    key={qc.label}
                    disabled={runningCmd}
                    onClick={() => executeCommand(qc.cmd)}
                    className="rounded-full border border-[#1d2837] bg-[#0c121b]/90 px-3 py-1.5 text-[11px] font-medium text-slate-300 transition hover:border-emerald-500/45 hover:bg-emerald-500/10 hover:text-white disabled:opacity-40"
                  >
                    {qc.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Live Command Result Stage (Framer Motion spring reveal) */}
            <AnimatePresence mode="wait">
              {cmdResult && (
                <motion.div
                  key={cmdResult.intent + cmdResult.latencyMs}
                  initial={{ opacity: 0, y: 10, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ type: 'spring', stiffness: 320, damping: 26 }}
                  className={`rounded-2xl border p-4 ${
                    cmdResult.status === 'alert'
                      ? 'border-sky-400/40 bg-sky-500/10'
                      : cmdResult.status === 'error'
                      ? 'border-rose-500/40 bg-rose-500/10'
                      : 'border-emerald-500/35 bg-emerald-500/8'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-white">
                      <CheckCircle2
                        className={`size-4 shrink-0 ${
                          cmdResult.status === 'alert'
                            ? 'text-sky-300'
                            : cmdResult.status === 'error'
                            ? 'text-rose-400'
                            : 'text-emerald-400'
                        }`}
                      />
                      {cmdResult.headline}
                    </div>
                    <span className="font-mono text-[10px] text-slate-400">
                      {cmdResult.latencyMs}ms · LIVE
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-300">{cmdResult.summary}</p>
                  {cmdResult.metrics.length > 0 && (
                    <div className="mt-3 grid gap-2 sm:grid-cols-3 font-mono">
                      {cmdResult.metrics.map((m) => (
                        <div
                          key={m.label}
                          className="rounded-xl border border-white/10 bg-black/35 px-3 py-2"
                        >
                          <div className="text-[9px] uppercase text-slate-400">{m.label}</div>
                          <div
                            className={`mt-0.5 truncate text-xs font-bold ${
                              m.tone === 'emerald'
                                ? 'text-emerald-300'
                                : m.tone === 'sky'
                                ? 'text-sky-300'
                                : m.tone === 'rose'
                                ? 'text-rose-300'
                                : 'text-white'
                            }`}
                          >
                            {m.value}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Right: Interactive 60fps Three.js 3D Titanium Virtual Card */}
          <div className="gsap-hero-stagger flex flex-col items-center lg:col-span-5">
            <ThreeVirtualCard
              balanceUsd={cardBalanceUsd}
              last4={primaryCard?.last4 || '4829'}
              frozen={isFrozen}
              statusLabel={
                isFrozen
                  ? 'AUTO-PAUSED'
                  : primaryCard
                  ? 'SHIELD ACTIVE'
                  : 'READY TO ACTIVATE'
              }
              pulseCounter={cardPulse}
              accent={accent}
            />
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              <button
                onClick={() => onNavigate('terminal')}
                className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-[#04110b] transition hover:opacity-90"
                style={{ backgroundColor: accent }}
              >
                Open Live Trading Terminal <ArrowRight className="size-3.5" />
              </button>
              <button
                onClick={() => onNavigate('bridge')}
                className="rounded-xl border border-[#243244] bg-[#101620] px-4 py-2 text-xs font-semibold text-white hover:bg-[#172231]"
              >
                Fund from Any Chain
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 2: LIVE GSAP PROGRAMMABLE MONEY-FLOW PIPELINE */}
      <AutopilotPipeline
        activeStage={activeStage}
        principalUsd={principalUsd}
        cardBalanceUsd={cardBalanceUsd}
        dcaUsd={dcaUsd}
        isFrozen={isFrozen}
        onSelectTab={onNavigate}
      />

      {/* SECTION 3: PROGRAMMABLE AUTOPILOT RULES (APPLE SHORTCUTS × FRAMER MOTION) */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-emerald-400">
              IF-THIS-THEN-THAT MONEY AUTOMATION
            </span>
            <h2 className="text-lg font-bold text-white">Programmable Autopilot Rules</h2>
          </div>
          <button
            onClick={() => onNavigate('vault')}
            className="text-xs font-semibold text-emerald-400 hover:text-emerald-300"
          >
            Customize Thresholds &amp; Mints →
          </button>
        </div>

        <div className="grid gap-3.5 md:grid-cols-2">
          {autopilotRules.map((r, idx) => (
            <motion.div
              key={r.id}
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: idx * 0.06, duration: 0.35 }}
              whileHover={{ y: -2 }}
              className="obsidian-card flex flex-col justify-between rounded-2xl p-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex size-9 items-center justify-center rounded-xl border border-white/10 bg-white/5">
                    {r.icon}
                  </span>
                  <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                    {r.trigger}
                  </span>
                </div>

                {r.onToggle ? (
                  <button
                    disabled={togglingRule !== null}
                    onClick={r.onToggle}
                    className={`relative h-6 w-11 rounded-full transition ${
                      r.active ? 'bg-emerald-500' : 'bg-slate-700'
                    }`}
                  >
                    <motion.span
                      layout
                      transition={{ type: 'spring', stiffness: 500, damping: 30 }}
                      className={`absolute top-0.5 block size-5 rounded-full bg-white shadow ${
                        r.active ? 'left-[22px]' : 'left-0.5'
                      }`}
                    />
                  </button>
                ) : (
                  <button
                    onClick={r.onClick}
                    className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/20"
                  >
                    {r.badge} ↗
                  </button>
                )}
              </div>

              <div className="mt-4 space-y-1.5">
                <div className="text-xs font-medium text-slate-400">{r.condition}</div>
                <div className="text-sm font-bold text-white">→ {r.action}</div>
              </div>
            </motion.div>
          ))}
        </div>
      </section>

      {/* SECTION 4: SELF-REPAYING FOREVER-SPEND SIMULATOR + LIVE SSE TELEMETRY */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="obsidian-card rounded-3xl p-6 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-emerald-400">
                REAL ON-CHAIN SOLANA ENGINE
              </span>
              <h2 className="mt-0.5 text-base font-bold text-white">
                Self-Repaying Virtual Card Calculator (Any Solana Wallet)
              </h2>
            </div>
            <span className="font-mono text-[11px] text-slate-400">
              Safe-Spend: <b className="text-emerald-300">${Number(shield?.safe_spend_ceiling_usd ?? 0).toFixed(2)}</b>
            </span>
          </div>

          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-500" />
              <input
                value={walletInput}
                onChange={(e) => setWalletInput(e.target.value)}
                className="w-full rounded-xl border border-[#1f2937] bg-[#070a0f] py-2 pl-9 pr-3 font-mono text-xs text-white focus:border-emerald-500/60 focus:outline-none"
              />
            </div>
            <button
              onClick={() => executeCommand(`Inspect wallet ${walletInput}`)}
              disabled={runningCmd}
              className="rounded-xl px-4 py-2 text-xs font-bold text-[#04110b]"
              style={{ backgroundColor: accent }}
            >
              Scan Live Wallet
            </button>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {yieldProjections.map((y) => (
              <div
                key={y.strategy}
                className="rounded-2xl border border-[#192330] bg-[#070a0f] p-4"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-xs font-semibold text-white">{y.strategy}</span>
                  <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                    {y.apy_pct}%
                  </span>
                </div>
                <div className="mt-2 font-mono text-lg font-bold text-emerald-300">
                  ${Number(y.monthly_card_spend_usd).toLocaleString()}/mo
                </div>
                <div className="text-[10px] text-slate-400">
                  Forever card budget · 0% principal sold
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Live Cryptographic Execution Stream */}
        <div className="obsidian-card flex flex-col rounded-3xl p-6 lg:col-span-5">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-bold text-white">
              <Terminal className="size-4 text-emerald-400" />
              Live Engine Execution Stream
            </h2>
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] text-emerald-400">
              <span className="size-1.5 rounded-full bg-emerald-400 animate-ping" />
              RUST SSE
            </span>
          </div>
          <div className="mt-3 max-h-[215px] flex-1 space-y-2 overflow-y-auto font-mono text-[11px]">
            {telemetryEvents.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#1e293b] p-5 text-center text-slate-500">
                Execute any command above to watch live Rust Axum, Alchemy RPC, Risk FSM, and Vibed
                API telemetry flow in real time.
              </div>
            ) : (
              telemetryEvents.slice(0, 12).map((ev) => (
                <div key={ev.id} className="rounded-xl border border-[#192330] bg-[#070a0f] p-2.5">
                  <div className="flex items-center justify-between">
                    <span
                      className={`font-bold uppercase ${
                        ev.status === 'alert' ? 'text-sky-300' : 'text-emerald-300'
                      }`}
                    >
                      [{ev.category}] {ev.title}
                    </span>
                    {ev.latency_ms ? (
                      <span className="text-[10px] text-slate-500">{ev.latency_ms}ms</span>
                    ) : null}
                  </div>
                  <div className="mt-0.5 text-slate-300 break-words">{ev.detail}</div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
