import React, { useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Lock,
  Play,
  Search,
  ShieldCheck,
  Snowflake,
  Sparkles,
  Wifi,
  Zap,
} from 'lucide-react';
import { TelemetryEvent, apiRequest } from '../lib/api';
import { TabKey } from './Navbar';

interface OverviewViewProps {
  accent: string;
  vaultData: any;
  cards: any[];
  telemetryEvents: TelemetryEvent[];
  onRefreshAll: () => Promise<void>;
  onNavigate: (tab: TabKey) => void;
}

const SAMPLE_WALLETS = [
  { label: 'Solana Whale Vault', addr: 'vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg' },
  { label: 'Jupiter Treasury', addr: 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4' },
];

export const OverviewView: React.FC<OverviewViewProps> = ({
  accent,
  vaultData,
  cards,
  telemetryEvents,
  onRefreshAll,
  onNavigate,
}) => {
  const [stepStates, setStepStates] = useState<Record<number, { status: string; detail: string }>>(
    {}
  );
  const [runningStep, setRunningStep] = useState<number | null>(null);
  const [tourCardId, setTourCardId] = useState<string | null>(null);

  // Real On-Chain Wallet Portfolio & Live Volatility Inspector
  const [inspectWallet, setInspectWallet] = useState(SAMPLE_WALLETS[0].addr);
  const [syncingWallet, setSyncingWallet] = useState(false);
  const [walletSyncRes, setWalletSyncRes] = useState<any>(null);
  const [syncErr, setSyncErr] = useState<string | null>(null);

  const profile = vaultData?.profile;
  const shield = vaultData?.shield;
  const primaryCard = cards[0] || null;
  const yieldProjections: any[] =
    walletSyncRes?.yield_projections || vaultData?.yield_projections || [];

  const principalFloor = Number(profile?.principal_floor_usd ?? 1000);
  const equity = Number(profile?.portfolio_equity_usd ?? 1220);
  const safeSpend = Number(shield?.safe_spend_ceiling_usd ?? 0);
  const dcaAccrued = Number(vaultData?.dca_accumulated_usd ?? 0);
  const maxDdPct = Math.round(Number(profile?.max_drawdown_pct ?? 0.15) * 100);
  const isCircuitOpen = profile?.risk_state === 'circuit_open';

  const handleInspectWallet = async (applyToVault: boolean) => {
    setSyncErr(null);
    setSyncingWallet(true);
    try {
      const res = await apiRequest<any>('/api/vault/sync-wallet', {
        method: 'POST',
        body: JSON.stringify({
          wallet_address: inspectWallet.trim(),
          apply_to_vault: applyToVault,
        }),
      });
      setWalletSyncRes(res);
      if (applyToVault) {
        await onRefreshAll();
      }
    } catch (e: any) {
      setSyncErr(e.message || 'Wallet sync failed');
    } finally {
      setSyncingWallet(false);
    }
  };

  const handleQuickFreeze = async () => {
    if (!primaryCard) {
      onNavigate('vault');
      return;
    }
    const action = primaryCard.frozen ? 'unfreeze' : 'freeze';
    try {
      await apiRequest(`/api/cards/${primaryCard.vibed_card_id}/${action}`, { method: 'POST' });
      await onRefreshAll();
    } catch {
      onNavigate('vault');
    }
  };

  const runJudgeStep = async (step: number) => {
    setRunningStep(step);
    try {
      if (step === 1) {
        const res = await apiRequest<any>('/api/bridge/quote', {
          method: 'POST',
          body: JSON.stringify({ source_chain_id: 8453, amount_usd: 250 }),
        });
        const best = res.routes?.[0];
        setStepStates((p) => ({
          ...p,
          1: {
            status: 'done',
            detail: best
              ? `${best.provider}: $250 Base USDC → $${best.expected_usdc_out} Solana USDC (~${best.eta_seconds}s · ${res.live_solver_count} live solvers)`
              : 'Live quotes retrieved',
          },
        }));
      } else if (step === 2) {
        const res = await apiRequest<any>('/api/vault/sync-wallet', {
          method: 'POST',
          body: JSON.stringify({
            wallet_address: SAMPLE_WALLETS[0].addr,
            apply_to_vault: false,
          }),
        });
        setWalletSyncRes(res);
        setStepStates((p) => ({
          ...p,
          2: {
            status: 'done',
            detail: `Alchemy RPC Slot #${res.solana_slot?.toLocaleString()}: $${Number(
              res.total_equity_usd
            ).toLocaleString()} across ${res.assets?.length || 1} assets · Live 24h Vol ${(
              Number(res.risk_telemetry?.realized_volatility_pct || 0.15) * 100
            ).toFixed(1)}% (${res.risk_telemetry?.candle_count || 0} OHLCV candles)`,
          },
        }));
      } else if (step === 3) {
        const res = await apiRequest<any>('/api/cards/issue', {
          method: 'POST',
          body: JSON.stringify({
            card_type: 'online',
            label: 'DenPay Virtual Card',
            first_topup_usd: 50,
          }),
        });
        setTourCardId(res.vibed_card_id);
        await onRefreshAll();
        setStepStates((p) => ({
          ...p,
          3: {
            status: 'done',
            detail: `Issued Vibed Sandbox virtual card ${res.vibed_card_id} loaded with $50.00 (${res.meta?.latency_ms}ms)`,
          },
        }));
      } else if (step === 4) {
        const cid = tourCardId || cards[0]?.vibed_card_id;
        if (!cid) throw new Error('Run Step 3 first to issue a virtual card.');
        const res = await apiRequest<any>(`/api/sandbox/cards/${cid}/spend`, {
          method: 'POST',
          body: JSON.stringify({ amount_usd: 18.4, merchant: 'STARBUCKS COFFEE' }),
        });
        await onRefreshAll();
        setStepStates((p) => ({
          ...p,
          4: {
            status: 'done',
            detail: `Approved $18.40 at STARBUCKS → Spend-to-DCA accrued +$${
              res.dca_accrual?.total_added_usd ?? '0.97'
            } into SOL!`,
          },
        }));
      } else if (step === 5) {
        const res = await apiRequest<any>('/api/vault/simulate-crash', {
          method: 'POST',
          body: JSON.stringify({ shock_pct: -0.25, scenario_name: 'Judge SOL -25% Flash Crash' }),
        });
        const cid = tourCardId || cards[0]?.vibed_card_id;
        let declineText = '';
        if (cid) {
          const sp = await apiRequest<any>(`/api/sandbox/cards/${cid}/spend`, {
            method: 'POST',
            body: JSON.stringify({ amount_usd: 25.0, merchant: 'LUXURY WATCH CO' }),
          });
          if (sp.blocked_by_circuit_breaker) {
            declineText = ' · Next $25 charge auto-DECLINED!';
          }
        }
        await onRefreshAll();
        setStepStates((p) => ({
          ...p,
          5: {
            status: 'done',
            detail: `Crash Shield AUTO-PAUSED (${res.frozen_vibed_cards?.length || 0} card frozen · Health ${
              res.evaluation.health_score
            }/100)${declineText}`,
          },
        }));
      }
    } catch (e: any) {
      setStepStates((p) => ({
        ...p,
        [step]: { status: 'error', detail: e.message || 'Step failed' },
      }));
    } finally {
      setRunningStep(null);
    }
  };

  const steps = [
    {
      num: 1,
      title: 'Live Cross-Chain Quote (Base → Solana)',
      sub: 'Parallel Relay + LI.FI + deBridge quote into Solana USDC',
    },
    {
      num: 2,
      title: 'On-Chain Wallet Sync & Live OHLCV Volatility',
      sub: 'Alchemy Mainnet RPC + real 1h Vibed Terminal candles → Safe-Spend math',
    },
    {
      num: 3,
      title: 'Issue & Fund Vibed Virtual Card ($50)',
      sub: 'Server-side Idempotency-Key proxy to Vibed Cards API (Sandbox)',
    },
    {
      num: 4,
      title: 'Simulate $18.40 Purchase → Spend-to-DCA',
      sub: 'Accrues round-up + 2% cashback into automatic SOL buy queue',
    },
    {
      num: 5,
      title: 'Trigger -25% Crash → Autonomous Auto-Pause',
      sub: 'Rust Risk FSM calls Vibed /freeze & declines follow-up charge',
    },
  ];

  // Dynamic chart Y calculation for smooth Principal Floor vs Profit Growth SVG
  const growthRatio = Math.max(0.75, Math.min(1.6, equity / Math.max(1, principalFloor)));
  const endY = Math.round(115 - (growthRatio - 0.8) * 110);

  return (
    <div className="space-y-5">
      {/* HERO 3-CARD ROW (Pixel-Faithful to Mockup #1: Dark Obsidian Luxury) */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Card 1: Protected Savings (Never Sold) */}
        <div className="obsidian-card flex flex-col justify-between rounded-2xl p-6 lg:col-span-3">
          <div>
            <span className="inline-flex size-10 items-center justify-center rounded-xl border border-emerald-500/25 bg-emerald-500/10">
              <Lock className="size-4 text-emerald-400" />
            </span>
            <div className="mt-5 text-xs font-medium text-slate-400">
              Protected Savings (Never Sold)
            </div>
            <div className="mt-1.5 font-mono text-3xl font-bold tracking-tight text-white">
              ${principalFloor.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
          </div>
          <div className="mt-5 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300">
              <ShieldCheck className="size-3.5" />
              Principal Locked
            </span>
            <span className="font-mono text-[11px] text-slate-500">
              Eq ${equity.toFixed(0)}
            </span>
          </div>
        </div>

        {/* Card 2 (Center Hero): Ready to Spend (From Profits) -> Glowing Flow -> Titanium Virtual Card */}
        <div className="obsidian-card relative overflow-hidden rounded-2xl p-6 lg:col-span-6">
          <div className="grid items-center gap-4 sm:grid-cols-12">
            <div className="sm:col-span-5">
              <div className="text-xs font-medium text-slate-400">
                Ready to Spend (From Profits)
              </div>
              <div className="mt-1.5 font-mono text-3xl font-bold tracking-tight text-white sm:text-4xl">
                ${safeSpend.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              <div className="mt-2 text-[11px] text-slate-400">
                Harvestable Alpha:{' '}
                <span className="font-mono font-semibold text-emerald-300">
                  ${Number(shield?.harvestable_alpha_usd ?? 0).toFixed(2)}
                </span>
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                Live Vol Haircut:{' '}
                <span className="font-mono text-slate-300">
                  {(Number(shield?.volatility_haircut_pct ?? 0.08) * 100).toFixed(1)}%
                </span>
              </div>
            </div>

            {/* Subtle Glowing Flow Line */}
            <div className="hidden items-center justify-center sm:col-span-1 sm:flex">
              <svg viewBox="0 0 60 40" className="h-10 w-full overflow-visible">
                <defs>
                  <linearGradient id="denpayFlow" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#22d39a" stopOpacity="0.15" />
                    <stop offset="100%" stopColor="#22d39a" stopOpacity="0.95" />
                  </linearGradient>
                </defs>
                <path
                  d="M 0 26 C 20 26, 32 14, 60 14"
                  fill="none"
                  stroke="url(#denpayFlow)"
                  strokeWidth="2.2"
                />
                <circle cx="58" cy="14" r="3" fill="#22d39a" />
              </svg>
            </div>

            {/* Matte-Black Brushed Titanium DenPay Virtual Card */}
            <div className="sm:col-span-6">
              <button
                onClick={() => onNavigate('vault')}
                className="titanium-card group relative block w-full rounded-2xl border border-white/10 p-5 text-left transition hover:border-emerald-400/40"
              >
                <div className="flex items-center justify-between">
                  <span className="flex size-7 items-center justify-center rounded-md bg-white/10 text-xs font-black text-white">
                    D
                  </span>
                  <div className="flex items-center gap-2">
                    {primaryCard?.frozen && (
                      <span className="rounded-full border border-sky-400/40 bg-sky-500/20 px-2 py-0.5 font-mono text-[9px] font-bold text-sky-200">
                        AUTO-PAUSED
                      </span>
                    )}
                    <Wifi className="size-4 rotate-90 text-slate-400" />
                  </div>
                </div>
                <div className="mt-7 font-mono text-lg font-bold text-white">
                  ${Number(primaryCard?.balance_usd ?? 0).toFixed(2)}
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <div>
                    <span className="text-xs font-bold text-white">DenPay</span>{' '}
                    <span className="text-xs text-slate-400">Virtual</span>
                  </div>
                  <div className="flex items-center gap-2 font-mono text-[10px] font-semibold text-slate-300">
                    <span>Apple Pay</span>
                    <span>·</span>
                    <span>G Pay</span>
                  </div>
                </div>
              </button>
            </div>
          </div>
        </div>

        {/* Card 3: Auto-Invested from Spending */}
        <div className="obsidian-card flex flex-col justify-between rounded-2xl p-6 lg:col-span-3">
          <div>
            <div className="text-xs font-medium text-slate-400">
              Auto-Invested from Spending
            </div>
            <div className="mt-1.5 font-mono text-3xl font-bold tracking-tight text-white">
              ${dcaAccrued.toFixed(2)}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              Spend-to-Save round-ups → <b className="text-slate-200">{profile?.dca_target_symbol || 'SOL'}</b>
            </div>
          </div>

          <div className="mt-5 flex items-center justify-between">
            <svg viewBox="0 0 64 20" className="h-5 w-14">
              <polyline
                fill="none"
                stroke={accent}
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                points="2,16 14,13 24,15 38,8 49,10 62,3"
              />
            </svg>
            <button
              onClick={() => onNavigate('vault')}
              className="text-xs font-semibold text-emerald-400 hover:text-emerald-300"
            >
              {vaultData?.dca_ready_to_execute ? 'Execute DCA →' : 'Configure →'}
            </button>
          </div>
        </div>
      </div>

      {/* FULL-WIDTH PROTECTED SAVINGS FLOOR VS PROFIT GROWTH AREA CHART (Mockup #1 Lower Section) */}
      <div className="obsidian-card rounded-2xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <span className="flex items-center gap-2 font-medium text-slate-200">
              <span className="size-2 rounded-full" style={{ backgroundColor: accent }} />
              Profit Growth (Live Equity: ${equity.toFixed(2)})
            </span>
            <span className="flex items-center gap-2 text-slate-400">
              <span className="inline-block w-4 border-t border-dashed border-slate-500" />
              Protected Savings Floor (${principalFloor.toFixed(0)})
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium ${
                isCircuitOpen
                  ? 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              }`}
            >
              <ShieldCheck className="size-3.5" />
              {isCircuitOpen
                ? 'Crash Shield Triggered — Virtual Card Auto-Paused'
                : `Crash Shield Active — Auto-pauses virtual card if market drops ${maxDdPct}%`}
            </span>

            <button
              onClick={() => onNavigate('bridge')}
              className="rounded-lg px-4 py-1.5 text-xs font-bold text-[#04110b] transition hover:opacity-90"
              style={{ backgroundColor: accent }}
            >
              Add Money
            </button>
            <button
              onClick={handleQuickFreeze}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#243040] bg-[#111722] px-3.5 py-1.5 text-xs font-semibold text-slate-200 hover:border-slate-500 hover:text-white"
            >
              <Snowflake className="size-3.5 text-sky-400" />
              {primaryCard?.frozen ? 'Resume Card' : 'Freeze Card'}
            </button>
          </div>
        </div>

        {/* Sleek Smooth Area Curve */}
        <div className="mt-5 h-[190px] w-full overflow-hidden rounded-xl border border-[#141c26] bg-[#080b10] p-3">
          <svg viewBox="0 0 900 155" preserveAspectRatio="none" className="h-full w-full">
            <defs>
              <linearGradient id="profitArea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={isCircuitOpen ? '#f43f5e' : '#22d39a'} stopOpacity="0.32" />
                <stop offset="100%" stopColor={isCircuitOpen ? '#f43f5e' : '#22d39a'} stopOpacity="0.01" />
              </linearGradient>
            </defs>
            {/* Subtle horizontal grid */}
            <line x1="0" y1="30" x2="900" y2="30" stroke="#151d28" strokeWidth="1" />
            <line x1="0" y1="70" x2="900" y2="70" stroke="#151d28" strokeWidth="1" />
            <line x1="0" y1="145" x2="900" y2="145" stroke="#151d28" strokeWidth="1" />

            {/* Protected Savings Floor dashed line */}
            <line x1="0" y1="108" x2="900" y2="108" stroke="#475569" strokeWidth="1.2" strokeDasharray="5 5" />
            <text x="10" y="102" fill="#94a3b8" fontSize="11" fontFamily="JetBrains Mono">
              Protected Savings Floor (${principalFloor.toFixed(0)})
            </text>

            {/* Profit Growth curve */}
            <path
              d={`M 0 108 C 140 105, 240 96, 360 88 C 480 80, 580 68, 700 54 C 780 44, 840 ${endY + 6}, 900 ${endY} L 900 155 L 0 155 Z`}
              fill="url(#profitArea)"
            />
            <path
              d={`M 0 108 C 140 105, 240 96, 360 88 C 480 80, 580 68, 700 54 C 780 44, 840 ${endY + 6}, 900 ${endY}`}
              fill="none"
              stroke={isCircuitOpen ? '#f43f5e' : '#22d39a'}
              strokeWidth="2.5"
            />
            <circle cx="896" cy={endY} r="4.5" fill={isCircuitOpen ? '#f43f5e' : '#22d39a'} />
          </svg>
        </div>
      </div>

      {/* REAL ON-CHAIN WALLET INSPECTOR & SELF-REPAYING YIELD PROJECTION */}
      <div className="obsidian-card rounded-2xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
              <Sparkles className="size-3.5" />
              LIVE ON-CHAIN SOLANA PORTFOLIO &amp; SELF-REPAYING YIELD ENGINE
            </div>
            <h2 className="mt-1 text-base font-bold text-white">
              Paste Any Solana Wallet → Calculate Live Safe-Spend &amp; Forever Monthly Card Power
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Reads real SOL + all SPL tokens via Alchemy Mainnet RPC, prices them via Vibed
              Terminal, computes real 1h OHLCV volatility, and projects self-repaying virtual card
              budgets without selling principal.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {SAMPLE_WALLETS.map((sw) => (
              <button
                key={sw.addr}
                onClick={() => setInspectWallet(sw.addr)}
                className="rounded-lg border border-[#1f2a38] bg-[#0b1017] px-2.5 py-1 text-[11px] text-slate-300 hover:border-emerald-500/40 hover:text-white"
              >
                Try: {sw.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-3 size-4 text-slate-500" />
            <input
              value={inspectWallet}
              onChange={(e) => setInspectWallet(e.target.value)}
              placeholder="Paste any Solana mainnet wallet address..."
              className="w-full rounded-xl border border-[#1f2937] bg-[#070a0f] py-2.5 pl-10 pr-3 font-mono text-xs text-white focus:border-emerald-500/60 focus:outline-none"
            />
          </div>
          <button
            onClick={() => handleInspectWallet(false)}
            disabled={syncingWallet}
            className="rounded-xl px-4 py-2.5 text-xs font-bold text-[#04110b] transition hover:opacity-90 disabled:opacity-50"
            style={{ backgroundColor: accent }}
          >
            {syncingWallet ? 'Syncing RPC + Candles...' : 'Analyze Live Wallet'}
          </button>
          <button
            onClick={() => handleInspectWallet(true)}
            disabled={syncingWallet}
            className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
          >
            Sync Into My Vault
          </button>
        </div>

        {syncErr && (
          <div className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
            {syncErr}
          </div>
        )}

        {walletSyncRes && (
          <div className="mt-4 grid gap-3 sm:grid-cols-4 font-mono">
            <div className="rounded-xl border border-[#1a2432] bg-[#070a10] p-3.5">
              <div className="text-[10px] text-slate-500">LIVE ON-CHAIN EQUITY</div>
              <div className="mt-1 text-lg font-bold text-white">
                ${Number(walletSyncRes.total_equity_usd).toLocaleString()}
              </div>
              <div className="text-[10px] text-emerald-400">
                Slot #{walletSyncRes.solana_slot?.toLocaleString()}
              </div>
            </div>
            <div className="rounded-xl border border-[#1a2432] bg-[#070a10] p-3.5">
              <div className="text-[10px] text-slate-500">SUGGESTED PRINCIPAL FLOOR (80%)</div>
              <div className="mt-1 text-lg font-bold text-white">
                ${Number(walletSyncRes.suggested_principal_floor_usd).toLocaleString()}
              </div>
              <div className="text-[10px] text-slate-400">
                {walletSyncRes.assets?.length || 1} priced on-chain assets
              </div>
            </div>
            <div className="rounded-xl border border-[#1a2432] bg-[#070a10] p-3.5">
              <div className="text-[10px] text-slate-500">LIVE 24H REALIZED VOL (OHLCV)</div>
              <div className="mt-1 text-lg font-bold text-amber-300">
                {(Number(walletSyncRes.risk_telemetry?.realized_volatility_pct || 0.15) * 100).toFixed(1)}%
              </div>
              <div className="text-[10px] text-slate-400">
                From {walletSyncRes.risk_telemetry?.candle_count || 0} live 1h candles
              </div>
            </div>
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5">
              <div className="text-[10px] text-emerald-300">CALCULATED SAFE-SPEND</div>
              <div className="mt-1 text-lg font-bold text-emerald-300">
                ${Number(walletSyncRes.shield?.safe_spend_ceiling_usd || 0).toLocaleString()}
              </div>
              <div className="text-[10px] text-slate-400">
                Haircut {(Number(walletSyncRes.shield?.volatility_haircut_pct || 0.08) * 100).toFixed(1)}%
              </div>
            </div>
          </div>
        )}

        {/* Self-Repaying DeFi Yield Monthly Card Spending Power */}
        {yieldProjections.length > 0 && (
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {yieldProjections.map((y) => (
              <div
                key={y.strategy}
                className="rounded-xl border border-[#192330] bg-[#070a10] p-3.5"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white">{y.strategy}</span>
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                    {y.apy_pct}% APY
                  </span>
                </div>
                <div className="mt-2 font-mono text-lg font-bold text-emerald-300">
                  ${Number(y.monthly_card_spend_usd).toLocaleString()}/mo
                </div>
                <div className="text-[11px] text-slate-400">
                  ${Number(y.daily_card_spend_usd).toFixed(2)}/day forever · {y.risk_tier} · 0%
                  principal sold
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 60-SECOND JUDGE PLAYGROUND & LIVE SSE TELEMETRY */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="obsidian-card rounded-2xl p-5 lg:col-span-7">
          <h2 className="flex items-center gap-2 text-sm font-bold text-white">
            <Zap className="size-4 text-emerald-400" />
            60-Second Zero-Login Interactive Judge Tour
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Verify every live production engine end-to-end with one click — zero login, zero funds.
          </p>
          <div className="mt-4 space-y-2.5">
            {steps.map((s) => {
              const st = stepStates[s.num];
              const isRunning = runningStep === s.num;
              return (
                <div
                  key={s.num}
                  className="rounded-xl border border-[#192330] bg-[#070a10] p-3.5"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <span
                        className={`flex size-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold ${
                          st?.status === 'done'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : st?.status === 'error'
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-[#141d29] text-slate-300'
                        }`}
                      >
                        {st?.status === 'done' ? <CheckCircle2 className="size-4" /> : s.num}
                      </span>
                      <div>
                        <div className="text-xs font-bold text-white">{s.title}</div>
                        <div className="text-[11px] text-slate-400">{s.sub}</div>
                      </div>
                    </div>
                    <button
                      onClick={() => runJudgeStep(s.num)}
                      disabled={runningStep !== null}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-40"
                    >
                      <Play className="size-3" />
                      {isRunning ? 'Running...' : 'Run'}
                    </button>
                  </div>
                  {st?.detail && (
                    <div
                      className={`mt-2 rounded-lg px-2.5 py-1.5 font-mono text-[11px] ${
                        st.status === 'error'
                          ? 'bg-rose-500/10 text-rose-200'
                          : 'bg-emerald-500/10 text-emerald-200'
                      }`}
                    >
                      {st.detail}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="obsidian-card flex flex-col rounded-2xl p-5 lg:col-span-5">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-bold text-white">
              <Activity className="size-4 text-emerald-400" />
              Glass Box Live Telemetry (SSE)
            </h2>
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] text-emerald-400">
              <span className="size-1.5 rounded-full bg-emerald-400 animate-ping" />
              LIVE
            </span>
          </div>
          <div className="mt-3 max-h-[395px] flex-1 space-y-2 overflow-y-auto font-mono text-[11px]">
            {telemetryEvents.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#1e293b] p-6 text-center text-slate-500">
                Run any Judge Tour step or sync a Solana wallet to watch live Rust Axum, Alchemy
                RPC, Risk FSM, and Vibed HMAC webhook telemetry stream here.
              </div>
            ) : (
              telemetryEvents.map((ev) => (
                <div key={ev.id} className="rounded-xl border border-[#192330] bg-[#070a10] p-2.5">
                  <div className="flex items-center justify-between">
                    <span
                      className={`font-bold uppercase ${
                        ev.status === 'alert'
                          ? 'text-rose-400'
                          : ev.status === 'warn'
                          ? 'text-amber-300'
                          : 'text-emerald-300'
                      }`}
                    >
                      [{ev.category}] {ev.title}
                    </span>
                    {ev.latency_ms !== null && ev.latency_ms !== undefined && (
                      <span className="text-[10px] text-slate-500">{ev.latency_ms}ms</span>
                    )}
                  </div>
                  <div className="mt-1 text-slate-300 break-words">{ev.detail}</div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
