import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Landmark,
  ArrowLeftRight,
  ChartCandlestick,
  CreditCard,
  LayoutGrid,
  Wallet,
  X,
  Send,
} from 'lucide-react';
import { SolanaWalletAdapter, detectSolanaWallets } from '../lib/wallets';

export const tabs = [
  ['overview', 'Overview', LayoutGrid],
  ['bridge', 'Transfer', ArrowLeftRight],
  ['terminal', 'Trade', ChartCandlestick],
  ['lending', 'Lend', Landmark],
  ['vault', 'Cards', CreditCard],
  ['telemetry', 'System', Activity],
] as const;
export type TabKey = (typeof tabs)[number][0];
export function Brand() {
  return (
    <span className="brand">
      <svg viewBox="0 0 34 32" width="32" fill="currentColor" aria-hidden="true">
        <path d="M8 2h11a14 14 0 1 1 0 28H0l4-7h15a7 7 0 1 0 0-14H4z" />
        <path d="M5 12h16l-4.5 8H.5z" />
      </svg>
      DenPay
    </span>
  );
}
interface Props {
  activeTab: TabKey;
  onSelectTab: (tab: TabKey) => void;
  solanaWallet: string | null;
  evmWallet: string | null;
  siwsAuthed: boolean;
  onConnectSolana: (adapter: SolanaWalletAdapter, sign: boolean) => Promise<void>;
  onDisconnectSolana: () => Promise<void>;
  onConnectEvm: () => Promise<void>;
  modalOpen: boolean;
  setModalOpen: (open: boolean) => void;
  mode?: string;
  bot?: string;
}
export function Navbar({
  activeTab,
  onSelectTab,
  solanaWallet,
  evmWallet,
  siwsAuthed,
  onConnectSolana,
  onDisconnectSolana,
  onConnectEvm,
  modalOpen,
  setModalOpen,
  mode,
  bot,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (modalOpen) {
      setError('');
      dialog.current?.showModal();
    } else dialog.current?.close();
  }, [modalOpen]);
  async function connect(action: () => Promise<void>) {
    setError('');
    setBusy(true);
    try {
      await action();
      setModalOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Connection failed');
    } finally {
      setBusy(false);
    }
  }
  const wallet = solanaWallet || evmWallet;
  return (
    <>
      <aside className="rail">
        <button className="wordmark" onClick={() => onSelectTab('overview')}>
          <Brand />
        </button>
        <nav aria-label="Main">
          {tabs.map(([key, label, Icon]) => (
            <button
              key={key}
              aria-current={key === activeTab ? 'page' : undefined}
              onClick={() => onSelectTab(key)}
            >
              <Icon size={19} />
              {label}
            </button>
          ))}
        </nav>
        {bot && (
          <a className="telegram" href={'https://t.me/' + bot} target="_blank" rel="noreferrer">
            <Send size={17} />
            Telegram
          </a>
        )}
      </aside>
      <header className="bar">
        <h1>{tabs.find(([id]) => id === activeTab)?.[1]}</h1>
        <button className="mobilebrand" onClick={() => onSelectTab('overview')}>
          <Brand />
        </button>
        <div className="flex items-center gap-4">
          <span className="mode">
            {!mode ? 'Connecting' : mode === 'sandbox' ? 'Card sandbox' : 'Live cards'}
          </span>
          <button className="btn wallet" onClick={() => setModalOpen(true)}>
            <Wallet size={16} />
            {wallet ? (
              wallet.slice(0, 4) + '…' + wallet.slice(-4)
            ) : (
              <>
                Connect<span className="hidden sm:inline">&nbsp;wallet</span>
              </>
            )}
          </button>
        </div>
      </header>
      <dialog ref={dialog} onClose={() => setModalOpen(false)} className="walletDialog">
        <div className="row">
          <h2>Wallets</h2>
          <button aria-label="Close" onClick={() => setModalOpen(false)}>
            <X size={20} />
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        <h3>Solana</h3>
        {solanaWallet && (
          <div className="row">
            <span>
              {solanaWallet.slice(0, 6)}…{solanaWallet.slice(-4)} {siwsAuthed ? '· Signed in' : ''}
            </span>
            <button className="btn" onClick={() => connect(onDisconnectSolana)}>
              Disconnect
            </button>
          </div>
        )}
        {!siwsAuthed &&
          detectSolanaWallets().map((w) => (
            <div key={w.id} className="row">
              <span>{w.name}</span>
              {w.installed ? (
                <div className="flex gap-2">
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() => connect(() => onConnectSolana(w, false))}
                  >
                    Trade only
                  </button>
                  <button
                    className="btn primary"
                    disabled={busy}
                    onClick={() => connect(() => onConnectSolana(w, true))}
                  >
                    Sign in
                  </button>
                </div>
              ) : (
                <small>Not detected</small>
              )}
            </div>
          ))}
        <h3>Ethereum &amp; other EVM networks</h3>
        {evmWallet ? (
          <p className="break-all">{evmWallet}</p>
        ) : (
          <button className="btn" disabled={busy} onClick={() => connect(onConnectEvm)}>
            Connect EVM wallet
          </button>
        )}
      </dialog>
    </>
  );
}
