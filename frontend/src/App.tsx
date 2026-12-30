import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Navbar, TabKey } from './components/Navbar';
import { AutopilotOSView } from './components/AutopilotOSView';
import { TerminalView } from './components/TerminalView';
import { BridgeView } from './components/BridgeView';
import { VaultView } from './components/VaultView';
import { TelemetryView } from './components/TelemetryView';
import { PublicConfig, TelemetryEvent, apiRequest } from './lib/api';
import { TerminalConfig, VibedTerminalClient } from './lib/vibedTerminal';
import {
  SolanaWalletAdapter,
  connectEvmWallet,
  connectSolanaWallet,
  signSolanaMessage,
} from './lib/wallets';

export function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [publicConfig, setPublicConfig] = useState<PublicConfig | null>(null);
  const [terminalConfig, setTerminalConfig] = useState<TerminalConfig | null>(null);

  const [solanaWallet, setSolanaWallet] = useState<string | null>(null);
  const [solanaProvider, setSolanaProvider] = useState<any>(null);
  const [siwsAuthed, setSiwsAuthed] = useState(false);
  const [evmWallet, setEvmWallet] = useState<string | null>(null);

  const [vaultData, setVaultData] = useState<any>(null);
  const [cards, setCards] = useState<any[]>([]);
  const [dcaData, setDcaData] = useState<any>(null);
  const [telemetryEvents, setTelemetryEvents] = useState<TelemetryEvent[]>([]);

  useEffect(() => {
    apiRequest<PublicConfig>('/api/config/public')
      .then((cfg) => setPublicConfig(cfg))
      .catch(() => {});
  }, []);

  const terminalClient = useMemo(() => {
    const key =
      publicConfig?.vibed_terminal_key || 'pk_term_723ad5da37ebaeb8d40b80de68b34538';
    const base =
      publicConfig?.vibed_terminal_base_url || 'https://vibed.cards/api/v1/terminal';
    return new VibedTerminalClient(key, base);
  }, [publicConfig]);

  useEffect(() => {
    terminalClient
      .getConfig()
      .then((cfg) => {
        setTerminalConfig(cfg);
        if (cfg.accent_color) {
          document.documentElement.style.setProperty('--denpay-accent', cfg.accent_color);
        }
      })
      .catch(() => {});
  }, [terminalClient]);

  const refreshAll = useCallback(async () => {
    try {
      const [v, c, d] = await Promise.all([
        apiRequest<any>('/api/vault'),
        apiRequest<any>('/api/cards'),
        apiRequest<any>('/api/vault/dca'),
      ]);
      setVaultData(v);
      setCards(c.cards || []);
      setDcaData(d);
    } catch {
      // ignore during boot
    }
  }, []);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    const es = new EventSource('/api/telemetry/stream');
    es.addEventListener('telemetry', (e: MessageEvent) => {
      try {
        const evt = JSON.parse(e.data) as TelemetryEvent;
        setTelemetryEvents((prev) => [evt, ...prev].slice(0, 60));
      } catch {
        // ignore
      }
    });
    return () => es.close();
  }, []);

  const handleConnectSolana = async (adapter: SolanaWalletAdapter, withSiws: boolean) => {
    const { publicKey, provider } = await connectSolanaWallet(adapter);
    setSolanaWallet(publicKey);
    setSolanaProvider(provider);

    if (withSiws) {
      const nonceRes = await apiRequest<{ nonce: string; message: string }>('/api/auth/nonce', {
        method: 'POST',
        body: JSON.stringify({ wallet_address: publicKey }),
      });
      const sig = await signSolanaMessage(provider, nonceRes.message);
      await apiRequest('/api/auth/verify', {
        method: 'POST',
        body: JSON.stringify({
          wallet_address: publicKey,
          nonce: nonceRes.nonce,
          message: nonceRes.message,
          signature: sig,
        }),
      });
      setSiwsAuthed(true);
      await refreshAll();
    }
  };

  const handleDisconnectSolana = async () => {
    try {
      await solanaProvider?.disconnect?.();
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setSolanaWallet(null);
    setSolanaProvider(null);
    setSiwsAuthed(false);
    await refreshAll();
  };

  const handleConnectEvm = async () => {
    try {
      const addr = await connectEvmWallet();
      setEvmWallet(addr);
    } catch (e: any) {
      alert(e?.message || 'Could not connect EVM wallet');
    }
  };

  const accent = terminalConfig?.accent_color || '#22d39a';
  const liveSol = vaultData?.live_market_telemetry;

  return (
    <div className="min-h-screen bg-[#07090d] text-slate-100">
      <Navbar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        terminalConfig={terminalConfig}
        vibedMode={publicConfig?.vibed_mode || 'sandbox'}
        solPrice={liveSol?.price_usd ? Number(liveSol.price_usd) : null}
        solChange24h={liveSol?.change_24h_pct ? Number(liveSol.change_24h_pct) : null}
        solanaWallet={solanaWallet}
        siwsAuthed={siwsAuthed}
        onConnectSolana={handleConnectSolana}
        onDisconnectSolana={handleDisconnectSolana}
        evmWallet={evmWallet}
        onConnectEvm={handleConnectEvm}
      />

      <main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.24, ease: 'easeOut' }}
          >
            {activeTab === 'overview' && (
              <AutopilotOSView
                accent={accent}
                vaultData={vaultData}
                cards={cards}
                telemetryEvents={telemetryEvents}
                onRefreshAll={refreshAll}
                onNavigate={setActiveTab}
              />
            )}
            {activeTab === 'terminal' && (
              <TerminalView
                client={terminalClient}
                terminalConfig={terminalConfig}
                solanaWallet={solanaWallet}
                solanaProvider={solanaProvider}
                onRequireWallet={() => alert('Click "Connect Wallet" in the top right to trade.')}
                onHarvestCreated={() => refreshAll()}
              />
            )}
            {activeTab === 'bridge' && (
              <BridgeView
                accent={accent}
                evmWallet={evmWallet}
                solanaWallet={solanaWallet}
                onConnectEvm={handleConnectEvm}
                onCardSettled={() => {
                  refreshAll();
                  setActiveTab('vault');
                }}
              />
            )}
            {activeTab === 'vault' && (
              <VaultView
                accent={accent}
                vaultData={vaultData}
                cards={cards}
                dcaData={dcaData}
                botUsername={publicConfig?.telegram_bot_username || 'Nyawitskw_bot'}
                terminalClient={terminalClient}
                solanaWallet={solanaWallet}
                solanaProvider={solanaProvider}
                onRefreshAll={refreshAll}
              />
            )}
            {activeTab === 'telemetry' && (
              <TelemetryView telemetryEvents={telemetryEvents} publicConfig={publicConfig} />
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      <footer className="mt-12 border-t border-[#141c26] py-6 text-xs text-slate-500">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-2 px-4 sm:px-6">
          <span>
            <b>DenPay</b> · Never-Sell Cross-Chain Wealth, Social Trading &amp; Virtual Card OS ·
            Non-custodial interface (virtual cards issued via Vibed)
          </span>
          <span className="font-mono text-[11px]">
            Rust Axum · PostgreSQL 17 · React + Tailwind · Solana Mainnet
          </span>
        </div>
      </footer>
    </div>
  );
}

export default App;
