import React, { useCallback, useEffect, useMemo, useState } from 'react';

import { Navbar, TabKey, tabs } from './components/Navbar';
import { ProductIntro } from './components/ProductIntro';
import { Overview } from './components/Overview';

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

const LendingView = React.lazy(() => import('./components/LendingView'));
const TerminalView = React.lazy(async () => ({
  default: (await import('./components/TerminalView')).TerminalView,
}));
export function App() {
  const currentTab = () => tabs.find(([id]) => id === location.hash.slice(1))?.[0] || 'overview';
  const [activeTab, setActiveTab] = useState<TabKey>(currentTab);
  const [section, setSection] = useState<'manage' | 'rules' | 'dca'>('manage');
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  function navigate(tab: TabKey, next: 'manage' | 'rules' | 'dca' = 'manage') {
    setSection(next);
    location.hash = tab;
    setActiveTab(tab);
    window.scrollTo(0, 0);
  }
  useEffect(() => {
    const update = () => {
      setActiveTab(currentTab());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  const [configError, setConfigError] = useState(false);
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
      .catch(() => setConfigError(true));
  }, []);

  const terminalClient = useMemo(() => {
    return new VibedTerminalClient(
      publicConfig?.vibed_terminal_key || '',
      publicConfig?.vibed_terminal_base_url,
    );
  }, [publicConfig]);

  useEffect(() => {
    if (publicConfig)
      terminalClient
        .getConfig()
        .then(setTerminalConfig)
        .catch(() => {});
  }, [terminalClient]);

  const latest = React.useRef(0);
  const refreshAll = useCallback(async () => {
    const request = ++latest.current;
    try {
      const [v, c, d] = await Promise.all([
        apiRequest<any>('/api/vault'),
        apiRequest<any>('/api/cards'),
        apiRequest<any>('/api/vault/dca'),
      ]);
      if (request !== latest.current) return;
      setFailed(false);
      setVaultData(v);
      setCards(c.cards || []);
      setDcaData(d);
    } catch {
      if (request !== latest.current) return;
      setVaultData(null);
      setCards([]);
      setDcaData(null);
      setFailed(true);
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
    setSolanaWallet(publicKey);
    setSolanaProvider(provider);
  };

  const handleDisconnectSolana = async () => {
    await apiRequest('/api/auth/logout', { method: 'POST' });
    try {
      await solanaProvider?.disconnect?.();
    } catch {
      /* Session already closed. */
    }
    setSolanaWallet(null);
    setSolanaProvider(null);
    setSiwsAuthed(false);
    await refreshAll();
  };

  const handleConnectEvm = async () => {
    setEvmWallet(await connectEvmWallet());
  };
  const accent = '#c3f56a';
  const sandbox = publicConfig?.vibed_mode === 'sandbox';
  return (
    <div className="shell">
      <Navbar
        activeTab={activeTab}
        onSelectTab={navigate}
        mode={publicConfig?.vibed_mode}
        bot={publicConfig?.telegram_bot_username}
        solanaWallet={solanaWallet}
        siwsAuthed={siwsAuthed}
        onConnectSolana={handleConnectSolana}
        onDisconnectSolana={handleDisconnectSolana}
        evmWallet={evmWallet}
        onConnectEvm={handleConnectEvm}
        modalOpen={open}
        setModalOpen={setOpen}
      />
      <main>
        {activeTab === 'overview' && !solanaWallet && !evmWallet && <ProductIntro />}
        {failed && (
          <div role="alert">
            {publicConfig?.vibed_livemode && !siwsAuthed ? (
              <button onClick={() => setOpen(true)}>Sign in to see balances</button>
            ) : (
              <>
                Balances unavailable. <button onClick={refreshAll}>Retry</button>
              </>
            )}
          </div>
        )}
        {!publicConfig ? (
          configError ? (
            <div role="alert">
              Service unavailable. <button onClick={() => location.reload()}>Reload</button>
            </div>
          ) : (
            <p className="text-sm text-gray-400">Loading account…</p>
          )
        ) : (
          <React.Suspense fallback={<p>Loading…</p>}>
            {activeTab === 'overview' && (
              <Overview
                key={solanaWallet}
                vault={vaultData}
                card={cards[0]}
                client={terminalClient}
                wallet={solanaWallet}
                navigate={navigate}
                connect={() => setOpen(true)}
                sandbox={sandbox}
              />
            )}
            {activeTab === 'lending' && (
              <LendingView
                key={String(siwsAuthed) + solanaWallet}
                wallet={siwsAuthed ? solanaWallet : null}
                provider={solanaProvider}
                connect={() => setOpen(true)}
                cards={cards}
                sandbox={sandbox}
              />
            )}
            {activeTab === 'terminal' && (
              <TerminalView
                key={String(siwsAuthed) + solanaWallet}
                signedIn={siwsAuthed}
                verification={publicConfig.swap_verification}
                sandbox={sandbox}
                client={terminalClient}
                terminalConfig={terminalConfig}
                solanaWallet={solanaWallet}
                solanaProvider={solanaProvider}
                onRequireWallet={() => setOpen(true)}
                onHarvestCreated={() => refreshAll()}
              />
            )}
            {activeTab === 'bridge' && (
              <BridgeView
                sandbox={sandbox}
                accent={accent}
                evmWallet={evmWallet}
                solanaWallet={solanaWallet}
                onConnectEvm={handleConnectEvm}
                onCardSettled={() => {
                  refreshAll();
                  navigate('vault');
                }}
              />
            )}
            {activeTab === 'vault' && (
              <VaultView
                signedIn={siwsAuthed}
                verification={publicConfig.swap_verification}
                key={String(siwsAuthed) + solanaWallet}
                initialSection={section}
                sandbox={sandbox}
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
          </React.Suspense>
        )}
      </main>
    </div>
  );
}
export default App;
