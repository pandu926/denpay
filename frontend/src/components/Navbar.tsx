import React, { useState } from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  ArrowLeftRight,
  CandlestickChart,
  CreditCard,
  Layers,
  ShieldCheck,
  X,
} from 'lucide-react';
import { TerminalConfig } from '../lib/vibedTerminal';
import { SolanaWalletAdapter, detectSolanaWallets } from '../lib/wallets';

export type TabKey = 'overview' | 'terminal' | 'bridge' | 'vault' | 'telemetry';

interface NavbarProps {
  activeTab: TabKey;
  onSelectTab: (tab: TabKey) => void;
  terminalConfig: TerminalConfig | null;
  solPrice?: number | null;
  solChange24h?: number | null;
  solanaWallet: string | null;
  siwsAuthed: boolean;
  onConnectSolana: (adapter: SolanaWalletAdapter, withSiws: boolean) => Promise<void>;
  onDisconnectSolana: () => void;
  evmWallet: string | null;
  onConnectEvm: () => Promise<void>;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  onSelectTab,
  terminalConfig,
  solPrice,
  solChange24h,
  solanaWallet,
  siwsAuthed,
  onConnectSolana,
  onDisconnectSolana,
  evmWallet,
  onConnectEvm,
}) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [walletErr, setWalletErr] = useState<string | null>(null);

  const accent = terminalConfig?.accent_color || '#22d39a';
  const brandName = terminalConfig?.name || 'DenPay';

  const primaryTabs: { key: TabKey; label: string; icon: React.ReactNode }[] = [
    { key: 'overview', label: 'Overview', icon: <Layers className="size-4" /> },
    { key: 'terminal', label: 'Trade', icon: <CandlestickChart className="size-4" /> },
    { key: 'bridge', label: 'Fund', icon: <ArrowLeftRight className="size-4" /> },
    { key: 'vault', label: 'Card', icon: <CreditCard className="size-4" /> },
  ];

  const handleConnect = async (adapter: SolanaWalletAdapter, withSiws: boolean) => {
    setWalletErr(null);
    setConnecting(adapter.id);
    try {
      await onConnectSolana(adapter, withSiws);
      setModalOpen(false);
    } catch (e: any) {
      setWalletErr(e?.message || 'Failed to connect wallet');
    } finally {
      setConnecting(null);
    }
  };

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-white/[0.07] bg-[#050507]/85 backdrop-blur-xl">
        <div className="mx-auto flex h-15 max-w-[1280px] items-center justify-between gap-3 px-4 sm:px-6">
          {/* Minimalist Wordmark */}
          <button
            onClick={() => onSelectTab('overview')}
            className="flex shrink-0 items-center gap-2.5 text-left"
          >
            <span
              className="flex size-7 items-center justify-center rounded-md text-xs font-extrabold text-[#050507]"
              style={{ backgroundColor: accent }}
            >
              D
            </span>
            <span className="text-[15px] font-semibold tracking-tight text-[#f5f5f7]">
              {brandName}
            </span>
          </button>

          {/* Desktop 4 Focused Links */}
          <nav className="hidden items-center gap-1 lg:flex">
            {primaryTabs.map((item) => {
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  onClick={() => onSelectTab(item.key)}
                  className={`relative rounded-lg px-3.5 py-1.5 text-[13px] font-medium transition ${
                    active ? 'text-white' : 'text-[#8e929b] hover:text-white'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="navPill"
                      transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                      className="absolute inset-0 rounded-lg bg-white/[0.08]"
                    />
                  )}
                  <span className="relative z-10">{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right Utilities */}
          <div className="flex shrink-0 items-center gap-2">
            {solPrice ? (
              <span className="hidden items-center gap-1.5 font-mono text-[11px] text-[#8e929b] xl:inline-flex">
                SOL <b className="text-white">${solPrice.toFixed(2)}</b>
                {solChange24h !== null && solChange24h !== undefined && (
                  <span className={solChange24h >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                    {solChange24h >= 0 ? '+' : ''}
                    {solChange24h.toFixed(1)}%
                  </span>
                )}
              </span>
            ) : null}

            <button
              onClick={() => onSelectTab('telemetry')}
              title="System Status & Audit"
              className={`hidden items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition lg:inline-flex ${
                activeTab === 'telemetry'
                  ? 'border-white/20 bg-white/10 text-white'
                  : 'border-white/[0.08] text-[#8e929b] hover:border-white/15 hover:text-white'
              }`}
            >
              <span className="size-1.5 rounded-full bg-emerald-400" />
              System
            </button>

            {evmWallet ? (
              <span className="hidden rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 font-mono text-[11px] text-slate-300 md:inline-flex">
                {evmWallet.slice(0, 5)}…{evmWallet.slice(-4)}
              </span>
            ) : (
              <button
                onClick={onConnectEvm}
                className="hidden rounded-lg border border-white/[0.08] px-2.5 py-1.5 text-[12px] font-medium text-[#8e929b] transition hover:border-white/20 hover:text-white md:inline-flex"
              >
                EVM
              </button>
            )}

            {solanaWallet ? (
              <div className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.06] px-3 py-1.5">
                <span className="size-1.5 rounded-full bg-emerald-400" />
                <span className="font-mono text-[12px] text-white">
                  {solanaWallet.slice(0, 4)}…{solanaWallet.slice(-4)}
                </span>
                {siwsAuthed && <ShieldCheck className="size-3.5 text-emerald-400" />}
                <button
                  onClick={onDisconnectSolana}
                  className="ml-0.5 text-[#8e929b] hover:text-white"
                  title="Disconnect"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ) : (
              <button
                onClick={() => setModalOpen(true)}
                className="rounded-lg bg-[#f5f5f7] px-3.5 py-1.5 text-[12px] font-semibold text-[#050507] transition hover:bg-white"
              >
                Connect
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile iOS-Style Frosted Bottom Dock Bar (Zero horizontal clip on 390px!) */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.08] bg-[#050507]/92 px-2 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden">
        <div className="mx-auto grid max-w-md grid-cols-5 py-1.5">
          {[
            ...primaryTabs,
            { key: 'telemetry' as TabKey, label: 'System', icon: <Activity className="size-4" /> },
          ].map((item) => {
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                onClick={() => onSelectTab(item.key)}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-lg py-1 text-[10px] font-medium transition ${
                  active ? 'text-white' : 'text-[#737882]'
                }`}
              >
                <span style={active ? { color: accent } : undefined}>{item.icon}</span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Solana Wallet Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md">
          <div className="surface-panel w-full max-w-sm rounded-2xl p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">Connect Solana Wallet</h3>
              <button
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-[#8e929b] hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-[#8e929b]">
              Non-custodial signing for live swaps and SIWS vault ownership.
            </p>

            {walletErr && (
              <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-200">
                {walletErr}
              </div>
            )}

            <div className="mt-4 divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-[#050507]">
              {detectSolanaWallets().map((w) => (
                <div key={w.id} className="flex items-center justify-between px-3.5 py-3">
                  <div>
                    <div className="text-xs font-semibold text-white">{w.name}</div>
                    <div className="text-[11px] text-[#737882]">
                      {w.installed ? 'Detected' : 'Not installed'}
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      disabled={!w.installed || connecting !== null}
                      onClick={() => handleConnect(w, false)}
                      className="rounded-md border border-white/10 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/5 disabled:opacity-35"
                    >
                      Trade
                    </button>
                    <button
                      disabled={!w.installed || connecting !== null}
                      onClick={() => handleConnect(w, true)}
                      className="rounded-md px-2.5 py-1 text-[11px] font-semibold text-[#050507] disabled:opacity-35"
                      style={{ backgroundColor: accent }}
                    >
                      SIWS
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
