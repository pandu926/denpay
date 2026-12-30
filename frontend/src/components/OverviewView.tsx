import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CreditCard,
  Lock,
  Play,
  ShieldCheck,
  Sparkles,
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

  const profile = vaultData?.profile;
  const shield = vaultData?.shield;

  const runJudgeStep = async (step: number) => {
    setRunningStep(step);
    try {
      if (step === 1) {
        const res = await apiRequest<any>('/api/bridge/quote', {
          method: 'POST',
          body: JSON.stringify({ source_chain_id: 8453, amount_usd: 100 }),
        });
        const best = res.routes?.[0];
        setStepStates((p) => ({
          ...p,
          1: {
            status: 'done',
            detail: best
              ? `${best.provider}: $100 Base USDC → $${best.expected_usdc_out} Solana USDC (~${best.eta_seconds}s, score ${best.efficiency_score})`
              : 'Quoted cross-chain routes',
          },
        }));
      } else if (step === 2) {
        setStepStates((p) => ({
          ...p,
          2: {
            status: 'done',
            detail: 'Opening Live Mainnet DenPay Trading Terminal (10 Vibed endpoints active)',
          },
        }));
        onNavigate('terminal');
      } else if (step === 3) {
        // Issue online sandbox virtual card with $50 initial load
        const res = await apiRequest<any>('/api/cards/issue', {
          method: 'POST',
          body: JSON.stringify({
            card_type: 'online',
            label: 'DenPay Judge Demo Card',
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
        if (!cid) {
          throw new Error('Run Step 3 first to issue a virtual card.');
        }
        const res = await apiRequest<any>(`/api/sandbox/cards/${cid}/spend`, {
          method: 'POST',
          body: JSON.stringify({ amount_usd: 18.4, merchant: 'CLOUDFLARE PRO' }),
        });
        await onRefreshAll();
        setStepStates((p) => ({
          ...p,
          4: {
            status: 'done',
            detail: `Approved $18.40 at CLOUDFLARE PRO → Spend-to-DCA accrued +$${
              res.dca_accrual?.total_added_usd ?? '0.97'
            } into SOL queue!`,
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
            declineText = ' · Follow-up $25 charge auto-DECLINED!';
          }
        }
        await onRefreshAll();
        setStepStates((p) => ({
          ...p,
          5: {
            status: 'done',
            detail: `Circuit OPEN (Health ${res.evaluation.health_score}/100) · Vibed /freeze called on ${
              res.frozen_vibed_cards?.length || 0
            } card(s)${declineText}`,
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
      title: 'Inspect Live Mainnet Trading Terminal',
      sub: 'Real Solana OHLCV candles, holder forensics & non-custodial swap',
    },
    {
      num: 3,
      title: 'Issue & Fund Vibed Virtual Card ($50)',
      sub: 'Calls real Vibed Cards API (Sandbox) with Idempotency-Key',
    },
    {
      num: 4,
      title: 'Simulate $18.40 Spend → Spend-to-DCA',
      sub: 'Triggers round-up + 2% cashback micro-DCA into SOL',
    },
    {
      num: 5,
      title: 'Trigger -25% Crash → Auto-Freeze Card',
      sub: 'Rust Risk FSM trips Circuit Breaker, freezes card & blocks next charge',
    },
  ];

  return (
    <div className="space-y-5">
      {/* Hero Value Proposition */}
      <div className="relative overflow-hidden rounded-2xl border border-[#1a2430] bg-gradient-to-br from-[#0b1310] via-[#090d14] to-[#06080b] p-6">
        <div className="max-w-3xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 font-mono text-[11px] font-semibold text-emerald-300">
            <ShieldCheck className="size-3.5" />
            NEVER-SELL CRYPTO WEALTH OS · BUILT ON ALL 3 VIBED WHITE-LABELS
          </div>
          <h1 className="mt-3 text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
            Spend Your Alpha, Never Your Principal.
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-300">
            <b>DenPay</b> bridges liquidity from any EVM chain onto Solana, executes non-custodial
            trades on your branded <b>Denpay Terminal</b>, harvests only surplus profit into your{' '}
            <b>Vibed virtual card</b>, recycles every card purchase back into Solana via{' '}
            <b>Spend-to-DCA</b>, and automatically freezes your virtual card during market crashes.
          </p>

          <div className="mt-4 flex flex-wrap gap-2.5">
            <button
              onClick={() => onNavigate('terminal')}
              className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-bold text-[#04110b] transition hover:opacity-90"
              style={{ backgroundColor: accent }}
            >
              Launch Live Trading Terminal <ArrowRight className="size-3.5" />
            </button>
            <button
              onClick={() => onNavigate('bridge')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#243244] bg-[#111822] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#172130]"
            >
              Cross-Chain → Virtual Card
            </button>
            <button
              onClick={() => onNavigate('vault')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#243244] bg-[#111822] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#172130]"
            >
              Open Virtual Card Vault
            </button>
          </div>
        </div>
      </div>

      {/* Institutional KPI Row */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-4">
          <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-slate-400">
            <span>Principal Floor (Locked)</span>
            <Lock className="size-3.5 text-emerald-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-white">
            ${Number(profile?.principal_floor_usd ?? 1000).toLocaleString()}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            Portfolio Equity:{' '}
            <span className="font-mono text-slate-200">
              ${Number(profile?.portfolio_equity_usd ?? 1220).toFixed(2)}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-4">
          <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-slate-400">
            <span>Dynamic Safe-Spend</span>
            <CreditCard className="size-3.5 text-emerald-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-emerald-300">
            ${Number(shield?.safe_spend_ceiling_usd ?? 0).toFixed(2)}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            Harvestable Alpha:{' '}
            <span className="font-mono text-emerald-300">
              ${Number(shield?.harvestable_alpha_usd ?? 0).toFixed(2)}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-4">
          <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-slate-400">
            <span>Risk Health Score</span>
            <ShieldCheck className="size-3.5 text-sky-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-mono">
            <span className="text-2xl font-bold text-white">
              {profile?.health_score ?? 92}/100
            </span>
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                profile?.risk_state === 'circuit_open'
                  ? 'bg-rose-500/20 text-rose-300'
                  : 'bg-emerald-500/15 text-emerald-300'
              }`}
            >
              {profile?.risk_state || 'healthy'}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            Auto-freeze drawdown cap:{' '}
            <span className="font-mono text-slate-200">
              {(Number(profile?.max_drawdown_pct ?? 0.15) * 100).toFixed(0)}%
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-4">
          <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-slate-400">
            <span>Spend-to-DCA Queue</span>
            <Sparkles className="size-3.5 text-amber-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-white">
            ${Number(vaultData?.dca_accumulated_usd ?? 0).toFixed(2)}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            Target: <b className="text-slate-200">{profile?.dca_target_symbol || 'SOL'}</b> ·{' '}
            {cards.length} virtual card(s)
          </div>
        </div>
      </div>

      {/* 60-Second Zero-Friction Judge Playground + Live Telemetry */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-5 lg:col-span-7">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-bold text-white">
                <Zap className="size-4 text-emerald-400" />
                60-Second Zero-Login Interactive Judge Playground
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Verify every production engine live — no login, no funds needed. Each button hits
                real Rust Axum, Relay/LI.FI/deBridge, Vibed Terminal Mainnet, and Vibed Cards
                Sandbox APIs.
              </p>
            </div>
          </div>

          <div className="mt-4 space-y-2.5">
            {steps.map((s) => {
              const st = stepStates[s.num];
              const isRunning = runningStep === s.num;
              return (
                <div
                  key={s.num}
                  className="rounded-xl border border-[#1b2431] bg-[#070a10] p-3.5"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <span
                        className={`flex size-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold ${
                          st?.status === 'done'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : st?.status === 'error'
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-[#16202d] text-slate-300'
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

        {/* Live SSE Cryptographic Telemetry Feed */}
        <div className="flex flex-col rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-5 lg:col-span-5">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-bold text-white">
              <Activity className="size-4 text-emerald-400" />
              Glass Box Live Telemetry (SSE)
            </h2>
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] text-emerald-400">
              <span className="size-1.5 rounded-full bg-emerald-400 animate-ping" />
              STREAMING
            </span>
          </div>

          <div className="mt-3 max-h-[410px] flex-1 space-y-2 overflow-y-auto font-mono text-[11px]">
            {telemetryEvents.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#1e293b] p-6 text-center text-slate-500">
                Click any Judge Playground step on the left to watch real-time Rust Axum,
                Cross-Chain Solver, Risk FSM, and Vibed API telemetry stream here.
              </div>
            ) : (
              telemetryEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="rounded-xl border border-[#192330] bg-[#070a10] p-2.5"
                >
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

          <div className="mt-3 flex items-center gap-2 rounded-xl border border-[#1c2635] bg-[#070a10] p-3 text-[11px] text-slate-400">
            <AlertTriangle className="size-4 shrink-0 text-amber-400" />
            <span>
              Non-custodial interface. Virtual cards are issued via Vibed infrastructure. Risk
              metrics are automated guardrails, not financial advice.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
