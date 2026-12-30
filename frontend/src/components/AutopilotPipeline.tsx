import React, { useEffect, useRef } from 'react';
import gsap from 'gsap';
import {
  ArrowLeftRight,
  Cpu,
  CreditCard,
  Lock,
  RefreshCw,
} from 'lucide-react';
import { TabKey } from './Navbar';

interface AutopilotPipelineProps {
  activeStage: number; // 0=idle, 1=bridge, 2=vault, 3=rules, 4=card, 5=dca
  principalUsd: number;
  cardBalanceUsd: number;
  dcaUsd: number;
  isFrozen: boolean;
  onSelectTab: (tab: TabKey) => void;
}

export const AutopilotPipeline: React.FC<AutopilotPipelineProps> = ({
  activeStage,
  principalUsd,
  cardBalanceUsd,
  dcaUsd,
  isFrozen,
  onSelectTab,
}) => {
  const pulseRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = pulseRef.current;
    if (!el) return;
    const tween = gsap.fromTo(
      el,
      { xPercent: -15, opacity: 0.25 },
      {
        xPercent: 105,
        opacity: 1,
        duration: activeStage > 0 ? 1.4 : 3.2,
        repeat: -1,
        ease: 'power1.inOut',
      }
    );
    return () => {
      tween.kill();
    };
  }, [activeStage]);

  const nodes: {
    id: number;
    title: string;
    metric: string;
    sub: string;
    tab: TabKey;
    icon: React.ReactNode;
  }[] = [
    {
      id: 1,
      title: '1. Any Chain In',
      metric: '6 EVM → SOL',
      sub: 'Relay · LI.FI · deBridge',
      tab: 'bridge',
      icon: <ArrowLeftRight className="size-4 text-sky-400" />,
    },
    {
      id: 2,
      title: '2. Principal Vault',
      metric: `$${principalUsd.toLocaleString()}`,
      sub: 'Locked · Never Sold',
      tab: 'vault',
      icon: <Lock className="size-4 text-emerald-400" />,
    },
    {
      id: 3,
      title: '3. Autopilot Engine',
      metric: isFrozen ? 'SHIELD TRIPPED' : 'ARMED 24/7',
      sub: 'Rust Risk & OHLCV FSM',
      tab: 'telemetry',
      icon: <Cpu className={`size-4 ${isFrozen ? 'text-sky-300' : 'text-emerald-400'}`} />,
    },
    {
      id: 4,
      title: '4. Virtual Card',
      metric: `$${cardBalanceUsd.toFixed(2)}`,
      sub: isFrozen ? 'Auto-Paused' : 'Apple Pay · G Pay',
      tab: 'vault',
      icon: <CreditCard className="size-4 text-emerald-300" />,
    },
    {
      id: 5,
      title: '5. Spend-to-SOL',
      metric: `+$${dcaUsd.toFixed(2)}`,
      sub: 'Round-up Auto-Buy',
      tab: 'terminal',
      icon: <RefreshCw className="size-4 text-amber-300" />,
    },
  ];

  return (
    <div className="obsidian-card relative overflow-hidden rounded-3xl p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-emerald-400">
            PROGRAMMABLE MONEY ENGINE · LIVE PIPELINE
          </span>
          <h2 className="mt-0.5 text-base font-bold text-white">
            How DenPay Moves Your Money Autonomously
          </h2>
        </div>
        <span className="font-mono text-[11px] text-slate-400">
          Click any stage to inspect live engine
        </span>
      </div>

      {/* Animated GSAP Energy Conduit Bar */}
      <div className="relative mt-5 hidden h-1 w-full overflow-hidden rounded-full bg-[#151e2b] lg:block">
        <div
          ref={pulseRef}
          className={`h-full w-44 rounded-full blur-[1px] ${
            isFrozen
              ? 'bg-gradient-to-r from-transparent via-sky-400 to-transparent'
              : 'bg-gradient-to-r from-transparent via-emerald-400 to-transparent'
          }`}
        />
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {nodes.map((n) => {
          const isLit = activeStage === n.id;
          return (
            <button
              key={n.id}
              onClick={() => onSelectTab(n.tab)}
              className={`group rounded-2xl border p-4 text-left transition duration-300 ${
                isLit
                  ? 'border-emerald-400/70 bg-emerald-500/12 shadow-lg shadow-emerald-500/10'
                  : 'border-[#1b2432] bg-[#080c12] hover:border-emerald-500/40 hover:bg-[#0d131d]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="flex size-8 items-center justify-center rounded-xl border border-white/10 bg-white/5">
                  {n.icon}
                </span>
                <span
                  className={`size-2 rounded-full ${
                    isLit
                      ? 'bg-emerald-400 animate-ping'
                      : isFrozen && n.id >= 3
                      ? 'bg-sky-400'
                      : 'bg-emerald-500/40'
                  }`}
                />
              </div>
              <div className="mt-3 text-[11px] font-semibold text-slate-400">{n.title}</div>
              <div className="mt-0.5 font-mono text-sm font-bold text-white">{n.metric}</div>
              <div className="mt-1 text-[10px] text-slate-500">{n.sub}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
