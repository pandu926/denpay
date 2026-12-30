import React, { useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  CandlestickChart,
  CreditCard,
  LayoutDashboard,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { TerminalConfig } from '../lib/vibedTerminal';
import {
  SolanaWalletAdapter,
  detectSolanaWallets,
} from '../lib/wallets';

export type TabKey = 'overview' | 'terminal' | 'bridge' | 'vault' | 'telemetry';

interface NavbarProps {
  activeTab: TabKey;
  onSelectTab: (tab: TabKey) => void;
  terminalConfig: TerminalConfig | null;
  vibedMode: string;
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
    { key: 'overview', label: 'Mission Control', icon: <LayoutDashboard className="size-4" /> },
    { key: 'terminal', label: 'Trading Terminal', icon: <CandlestickChart className="size-4" /> },
    { key: 'bridge', label: 'Cross-Chain', icon: <ArrowLeftRight className="size-4" /> },
    { key: 'vault', label: 'Virtual Card Vault', icon: <CreditCard className="size-4" /> },
    { key: 'telemetry', label: 'Telemetry', icon: <Activity className="size-4" /> },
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
      <header className="sticky top-0 z-40 border-b border-[#18202a] bg-[#06080b]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Brand */}
          <div className="flex items-center gap-3">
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
                  className="flex size-8 items-center justify-center rounded-lg text-sm font-extrabold text-[#04110b] shadow-sm"
                  style={{ backgroundColor: accent }}
                >
                  D
                </span>
              )}
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[16px] font-bold tracking-tight text-white">
                    {brandName}
                  </span>
                  <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                    {vibedMode === 'live' ? 'MAINNET LIVE' : 'SANDBOX + LIVE TERM'}
                  </span>
                </div>
                <div className="hidden text-[11px] text-slate-400 sm:block">
                  Never-Sell Wealth &amp; Virtual Card OS · Solana
                </div>
              </div>
            </button>
          </div>

          {/* Desktop Nav */}
          <nav className="hidden items-center gap-1 rounded-xl border border-[#1a222d] bg-[#0b0f15] p-1 lg:flex">
            {navItems.map((item) => {
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  onClick={() => onSelectTab(item.key)}
                  className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-[13px] font-medium transition ${
                    active
                      ? 'bg-[#161f2b] text-white shadow-sm'
                      : 'text-slate-400 hover:bg-[#111720] hover:text-slate-200'
                  }`}
                >
                  <span style={active ? { color: accent } : undefined}>{item.icon}</span>
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Wallet Controls */}
          <div className="flex items-center gap-2">
            {evmWallet ? (
              <span className="hidden rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 font-mono text-[11px] text-sky-300 md:inline-flex">
                EVM {evmWallet.slice(0, 5)}…{evmWallet.slice(-4)}
              </span>
            ) : (
              <button
                onClick={onConnectEvm}
                className="hidden rounded-lg border border-[#1f2937] bg-[#0d1219] px-2.5 py-1.5 text-[12px] font-medium text-slate-300 hover:border-slate-600 hover:text-white md:inline-flex"
              >
                + EVM
              </button>
            )}

            {solanaWallet ? (
              <div className="flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5">
                <ShieldCheck className="size-3.5 text-emerald-400" />
                <span className="font-mono text-[12px] font-medium text-emerald-200">
                  {solanaWallet.slice(0, 4)}…{solanaWallet.slice(-4)}
                </span>
                {siwsAuthed && (
                  <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[9px] font-bold text-emerald-300">
                    SIWS
                  </span>
                )}
                <button
                  onClick={onDisconnectSolana}
                  className="ml-1 text-slate-400 hover:text-white"
                  title="Disconnect"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ) : (
              <button
                onClick={() => setModalOpen(true)}
                className="flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-[13px] font-semibold text-[#04110b] transition hover:opacity-90"
                style={{ backgroundColor: accent }}
              >
                <Wallet className="size-4" />
                Connect Wallet
              </button>
            )}
          </div>
        </div>

        {/* Mobile Nav */}
        <div className="flex items-center gap-1 overflow-x-auto border-t border-[#141b24] px-3 py-2 lg:hidden">
          {navItems.map((item) => {
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                onClick={() => onSelectTab(item.key)}
                className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium ${
                  active
                    ? 'bg-[#161f2b] text-white'
                    : 'text-slate-400 hover:text-slate-200'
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-[#1f2937] bg-[#0c1017] p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-white">Connect Solana Wallet</h3>
                <p className="text-xs text-slate-400">
                  Non-custodial signing for DenPay Terminal swaps &amp; SIWS Vault Auth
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
                  className="flex items-center justify-between rounded-xl border border-[#1e293b] bg-[#111722] p-3.5"
                >
                  <div>
                    <div className="text-sm font-semibold text-white">{w.name}</div>
                    <div className="text-[11px] text-slate-400">
                      {w.installed ? 'Extension detected' : 'Not installed'}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      disabled={!w.installed || connecting !== null}
                      onClick={() => handleConnect(w, false)}
                      className="rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                    >
                      {connecting === w.id ? '...' : 'Trade Only'}
                    </button>
                    <button
                      disabled={!w.installed || connecting !== null}
                      onClick={() => handleConnect(w, true)}
                      className="rounded-lg px-3 py-1.5 text-xs font-semibold text-[#04110b] disabled:opacity-40"
                      style={{ backgroundColor: accent }}
                    >
                      {connecting === w.id ? 'Signing...' : 'SIWS Login'}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 rounded-xl border border-[#1c2430] bg-[#090d13] p-3 text-[11px] text-slate-400">
              No wallet right now? You can explore live market data, cross-chain quotes, and the full
              Sandbox Virtual Card &amp; Circuit Breaker demo immediately without connecting.
            </div>
          </div>
        </div>
      )}
    </>
  );
};
