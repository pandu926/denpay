import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Navbar, TabKey } from './components/Navbar';
import { OverviewView } from './components/OverviewView';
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

  // Bootstrap public config from Rust Axum backend
  useEffect(() => {
    apiRequest<PublicConfig>('/api/config/public')
      .then((cfg) => setPublicConfig(cfg))
      .catch(() => {});
  }, []);

  // Build Vibed Terminal Client using publishable key from public config
  const terminalClient = useMemo(() => {
    const key =
      publicConfig?.vibed_terminal_key || 'pk_term_723ad5da37ebaeb8d40b80de68b34538';
    const base =
      publicConfig?.vibed_terminal_base_url || 'https://vibed.cards/api/v1/terminal';
    return new VibedTerminalClient(key, base);
  }, [publicConfig]);

  // Fetch brand config from GET /api/v1/terminal/config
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

  // Fetch Vault, Cards, DCA state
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
      // ignore during initial boot
    }
  }, []);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  // Subscribe to real-time SSE Telemetry stream
  useEffect(() => {
    const es = new EventSource('/api/telemetry/stream');
    es.addEventListener('telemetry', (e: MessageEvent) => {
      try {
        const evt = JSON.parse(e.data) as TelemetryEvent;
        setTelemetryEvents((prev) => [evt, ...prev].slice(0, 60));
      } catch {
        // ignore parse errors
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

  return (
    <div className="min-h-screen bg-[#06080b] text-slate-100">
      <Navbar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        terminalConfig={terminalConfig}
        vibedMode={publicConfig?.vibed_mode || 'sandbox'}
        solanaWallet={solanaWallet}
        siwsAuthed={siwsAuthed}
        onConnectSolana={handleConnectSolana}
        onDisconnectSolana={handleDisconnectSolana}
        evmWallet={evmWallet}
        onConnectEvm={handleConnectEvm}
      />

      <main className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6">
        {activeTab === 'overview' && (
          <OverviewView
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
            onRefreshAll={refreshAll}
          />
        )}
        {activeTab === 'telemetry' && (
          <TelemetryView telemetryEvents={telemetryEvents} publicConfig={publicConfig} />
        )}
      </main>

      <footer className="mt-10 border-t border-[#141c27] py-6 text-center text-xs text-slate-500">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 sm:px-6">
          <span>
            <b>DenPay</b> · Never-Sell Cross-Chain Wealth &amp; Virtual Card OS · Built on Solana
            &amp; Vibed White-Labels
          </span>
          <span className="font-mono text-[11px]">
            Rust Axum · PostgreSQL 17 · React + Tailwind · Non-Custodial
          </span>
        </div>
      </footer>
    </div>
  );
}

export default App;
