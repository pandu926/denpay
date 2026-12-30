import React, { useState } from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  ArrowLeftRight,
  CandlestickChart,
  CreditCard,
  Cpu,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { TerminalConfig } from '../lib/vibedTerminal';
import { SolanaWalletAdapter, detectSolanaWallets } from '../lib/wallets';

export type TabKey = 'overview' | 'terminal' | 'bridge' | 'vault' | 'telemetry';

interface NavbarProps {
  activeTab: TabKey;
  onSelectTab: (tab: TabKey) => void;
  terminalConfig: TerminalConfig | null;
  vibedMode: string;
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
  vibedMode,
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

  const navItems: { key: TabKey; label: string; icon: React.ReactNode }[] = [
    { key: 'overview', label: 'Autopilot OS', icon: <Cpu className="size-3.5" /> },
    { key: 'terminal', label: 'Trade', icon: <CandlestickChart className="size-3.5" /> },
    { key: 'bridge', label: 'Add Money', icon: <ArrowLeftRight className="size-3.5" /> },
    { key: 'vault', label: 'Virtual Card', icon: <CreditCard className="size-3.5" /> },
    { key: 'telemetry', label: 'Telemetry', icon: <Activity className="size-3.5" /> },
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
      <header className="sticky top-0 z-40 border-b border-[#141c26] bg-[#07090d]/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1400px] items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          {/* Brand */}
          <button
            onClick={() => onSelectTab('overview')}
            className="flex items-center gap-2.5 text-left"
          >
            {terminalConfig?.logo_url ? (
              <img
                src={terminalConfig.logo_url}
                alt={brandName}
                className="size-8 rounded-lg object-cover"
              />
            ) : (
              <span
                className="flex size-8 items-center justify-center rounded-lg text-sm font-black tracking-tight text-[#04110b] shadow-lg shadow-emerald-500/15"
                style={{ backgroundColor: accent }}
              >
                D
              </span>
            )}
            <div className="flex items-center gap-2">
              <span className="text-[17px] font-bold tracking-tight text-white">
                {brandName}
              </span>
              <span className="hidden rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-300 sm:inline-flex">
                {vibedMode === 'live' ? 'SOLANA LIVE' : 'SOLANA MAINNET'}
              </span>
            </div>
          </button>

          {/* Center Minimalist Nav with Framer Motion Spring Magnetic Pill */}
          <nav className="hidden items-center gap-1 rounded-xl border border-[#18212e] bg-[#0b0f16] p-1 lg:flex">
            {navItems.map((item) => {
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  onClick={() => onSelectTab(item.key)}
                  className={`relative flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[13px] font-medium transition ${
                    active ? 'text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="navActivePill"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute inset-0 rounded-lg bg-[#16202e]"
                    />
                  )}
                  <span className="relative z-10 flex items-center gap-1.5">
                    <span style={active ? { color: accent } : undefined}>{item.icon}</span>
                    {item.label}
                  </span>
                </button>
              );
            })}
          </nav>

          {/* Right Live Ticker & Wallet Pill */}
          <div className="flex items-center gap-2.5">
            {solPrice ? (
              <div className="hidden items-center gap-2 rounded-full border border-[#1a2432] bg-[#0d1118] px-3 py-1.5 font-mono text-[11px] xl:flex">
                <span className="text-slate-400">SOL</span>
                <span className="font-semibold text-white">${solPrice.toFixed(2)}</span>
                {solChange24h !== null && solChange24h !== undefined && (
                  <span className={solChange24h >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                    {solChange24h >= 0 ? '+' : ''}
                    {solChange24h.toFixed(2)}%
                  </span>
                )}
              </div>
            ) : null}

            {evmWallet ? (
              <span className="hidden rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 font-mono text-[11px] text-sky-300 md:inline-flex">
                EVM {evmWallet.slice(0, 5)}…{evmWallet.slice(-4)}
              </span>
            ) : (
              <button
                onClick={onConnectEvm}
                className="hidden rounded-full border border-[#1e293b] bg-[#0d121a] px-3 py-1.5 text-[12px] font-medium text-slate-300 transition hover:border-slate-600 hover:text-white md:inline-flex"
              >
                + EVM
              </button>
            )}

            {solanaWallet ? (
              <div className="flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-[#0d1714] px-3.5 py-1.5">
                <span className="size-2 rounded-full bg-emerald-400" />
                <span className="font-mono text-[12px] font-medium text-emerald-100">
                  {solanaWallet.slice(0, 4)}…{solanaWallet.slice(-4)}
                </span>
                {siwsAuthed && (
                  <ShieldCheck className="size-3.5 text-emerald-400" />
                )}
                <button
                  onClick={onDisconnectSolana}
                  className="ml-0.5 text-slate-400 hover:text-white"
                  title="Disconnect"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ) : (
              <button
                onClick={() => setModalOpen(true)}
                className="flex items-center gap-2 rounded-full border border-emerald-500/30 bg-[#0d1614] px-4 py-1.5 text-[13px] font-semibold text-white transition hover:border-emerald-400/60 hover:bg-[#11211d]"
              >
                <span className="size-2 rounded-full" style={{ backgroundColor: accent }} />
                <Wallet className="size-3.5 text-emerald-400" />
                Connect Wallet
              </button>
            )}
          </div>
        </div>

        {/* Mobile Nav */}
        <div className="flex items-center gap-1 overflow-x-auto border-t border-[#121923] px-3 py-2 lg:hidden">
          {navItems.map((item) => {
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                onClick={() => onSelectTab(item.key)}
                className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium ${
                  active ? 'bg-[#151d28] text-white' : 'text-slate-400'
                }`}
              >
                <span style={active ? { color: accent } : undefined}>{item.icon}</span>
                {item.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* Solana Wallet Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md">
          <div className="obsidian-card w-full max-w-md rounded-2xl p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-white">Connect Solana Wallet</h3>
                <p className="mt-0.5 text-xs text-slate-400">
                  Non-custodial signing for live swaps &amp; SIWS Vault security
                </p>
              </div>
              <button
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>

            {walletErr && (
              <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
                {walletErr}
              </div>
            )}

            <div className="mt-5 space-y-2.5">
              {detectSolanaWallets().map((w) => (
                <div
                  key={w.id}
                  className="flex items-center justify-between rounded-xl border border-[#1d2734] bg-[#0a0e14] p-3.5"
                >
                  <div>
                    <div className="text-sm font-semibold text-white">{w.name}</div>
                    <div className="text-[11px] text-slate-400">
                      {w.installed ? 'Detected in browser' : 'Extension not installed'}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      disabled={!w.installed || connecting !== null}
                      onClick={() => handleConnect(w, false)}
                      className="rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                    >
                      {connecting === w.id ? '...' : 'Connect'}
                    </button>
                    <button
                      disabled={!w.installed || connecting !== null}
                      onClick={() => handleConnect(w, true)}
                      className="rounded-lg px-3 py-1.5 text-xs font-bold text-[#04110b] disabled:opacity-40"
                      style={{ backgroundColor: accent }}
                    >
                      {connecting === w.id ? 'Signing...' : 'SIWS Sign-In'}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 rounded-xl border border-[#18212d] bg-[#070a0f] p-3 text-[11px] text-slate-400">
              Zero-Knowledge Demo active: you can inspect any Solana wallet, get live cross-chain
              quotes, trade-probe live tokens, and test the Virtual Card Crash Shield with zero
              login.
            </div>
          </div>
        </div>
      )}
    </>
  );
};
