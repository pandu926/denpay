import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  ArrowLeftRight,
  Plus,
  SlidersHorizontal,
  Shield,
  Coins,
  ChevronRight,
  RefreshCw,
  Wallet,
  Eye,
  EyeOff,
} from 'lucide-react';
import { VibedTerminalClient, TerminalCandle } from '../lib/vibedTerminal';
import { apiRequest } from '../lib/api';
import { VirtualCard } from './VirtualCard';
import type { TabKey } from './Navbar';

const usd = (n: unknown) =>
  n == null || !Number.isFinite(Number(n))
    ? '—'
    : Number(n).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const percent = (n: unknown) => (n == null ? '—' : Number((Number(n) * 100).toFixed(2)) + '%');
const periods = { '1D': '15m', '1W': '1h', '1M': '4h' } as const;
function Market({ client, trade }: { client: VibedTerminalClient; trade: () => void }) {
  const [period, choose] = useState<keyof typeof periods>('1D');
  const [data, setData] = useState<TerminalCandle[] | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    setData(null);
    setHover(null);
    const mint = 'So11111111111111111111111111111111111111112';
    const load = () =>
      client
        .getCandles(mint, periods[period])
        .catch((error) => {
          if (!active || period !== '1D') throw error;
          return client.getCandles(mint, '1h');
        })
        .then(({ candles }) => {
          const sorted = candles.filter((c) => c.t > 0 && c.c > 0).sort((a, b) => a.t - b.t);
          const end = sorted.at(-1)?.t || 0;
          const start = end - 86400 * { '1D': 1, '1W': 7, '1M': 30 }[period];
          if (active) setData(sorted.filter((c) => c.t >= start));
        })
        .catch(() => {
          if (active) setData([]);
        });
    load();
    const timer = setInterval(load, 90000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [period, client]);
  const prices = data?.map((c) => Number(c.c)) || [];
  const low = Math.min(...prices),
    high = Math.max(...prices);
  const idx = hover == null ? prices.length - 1 : Math.min(hover, prices.length - 1);
  const change = (prices[idx] / prices[0] - 1) * 100;
  const x = (i: number) => (i * 600) / Math.max(prices.length - 1, 1);
  const y = (p: number) => (high === low ? 80 : 151 - (139 * (p - low)) / (high - low));
  const line = prices.map((p, i) => x(i) + ',' + y(p)).join(' ');
  const date = (i: number) =>
    new Date(data![i].t * 1000).toLocaleString(
      'en-US',
      period === '1D'
        ? { hour: '2-digit', minute: '2-digit', hour12: false }
        : { month: 'short', day: 'numeric' },
    );
  return (
    <section className="panel market">
      <div className="row">
        <button className="pair" onClick={trade}>
          <svg viewBox="0 0 32 32" width="28" aria-hidden="true">
            <defs>
              <linearGradient id="sol" x2="0" y2="1">
                <stop stopColor="#52f7bc" />
                <stop offset="1" stopColor="#a07aff" />
              </linearGradient>
            </defs>
            <path fill="url(#sol)" d="M7 4h23l-5 5H2zm-5 9h23l5 5H7zm5 9h23l-5 5H2z" />
          </svg>
          Solana <small>SOL</small>
          <ArrowUpRight size={15} />
        </button>
        <div className="ranges">
          {Object.keys(periods).map((p) => (
            <button
              key={p}
              aria-pressed={p === period}
              onClick={() => choose(p as keyof typeof periods)}
            >
              {p}
            </button>
          ))}
        </div>
      </div>
      {prices.length > 1 ? (
        <>
          <div className="price">
            {usd(prices[idx])}{' '}
            <small className={change < 0 ? 'down' : 'up'}>
              {change >= 0 ? '+' : ''}
              {change.toFixed(2)}%
            </small>
            {hover != null && <small>{date(idx)}</small>}
          </div>
          <svg
            className="graph"
            role="img"
            aria-label={'SOL price, ' + period}
            viewBox="0 0 600 165"
            preserveAspectRatio="none"
            onPointerLeave={() => setHover(null)}
            onPointerMove={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              setHover(
                Math.max(0, Math.round(((e.clientX - box.left) / box.width) * (prices.length - 1))),
              );
            }}
          >
            <defs>
              <linearGradient id="fade" x2="0" y2="1">
                <stop stopColor="currentColor" stopOpacity=".22" />
                <stop offset="1" stopColor="currentColor" stopOpacity="0" />
              </linearGradient>
            </defs>
            {[10, 58, 106, 154].map((n) => (
              <path key={n} d={'M0 ' + n + 'h600'} stroke="#313436" strokeDasharray="4 5" />
            ))}
            <polygon points={'0,165 ' + line + ' 600,165'} fill="url(#fade)" />
            <polyline
              points={line}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            {hover != null && (
              <path d={'M' + x(idx) + ' 0v165'} stroke="currentColor" strokeDasharray="2 4" />
            )}
            <circle cx={x(idx)} cy={y(prices[idx])} r="4" fill="currentColor" />
          </svg>
          <div className="row axis">
            {[0, 1, 2, 3, 4].map((i) => (
              <span key={i}>{date(Math.round((i * (prices.length - 1)) / 4))}</span>
            ))}
          </div>
        </>
      ) : (
        <p className="empty">{data ? 'Price history unavailable' : 'Loading prices…'}</p>
      )}
    </section>
  );
}

interface Props {
  vault: any;
  card?: any;
  client: VibedTerminalClient;
  wallet: string | null;
  navigate: (tab: TabKey, section?: 'manage' | 'rules' | 'dca') => void;
  connect: () => void;
  sandbox: boolean;
}
export function Overview({ vault, card, client, wallet, navigate, connect, sandbox }: Props) {
  const [hidden, hide] = useState(false);
  const [address, setAddress] = useState(wallet || '');
  const [snapshot, setSnapshot] = useState<any>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function inspect() {
    setBusy(true);
    setError('');
    setSnapshot(null);
    try {
      setSnapshot(
        await apiRequest('/api/vault/sync-wallet', {
          method: 'POST',
          body: JSON.stringify({ wallet_address: address.trim(), apply_to_vault: false }),
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Wallet unavailable');
    } finally {
      setBusy(false);
    }
  }
  const p = vault?.profile,
    s = vault?.shield;
  const equity = Number(p?.portfolio_equity_usd);
  const floor = Math.min(equity, Number(p?.principal_floor_usd));
  const threshold = Math.min(equity, Number(s?.protected_threshold_usd));
  const money = (n: unknown) => (hidden ? '••••' : usd(n));
  return (
    <>
      <div className="introLinks">
        <h2>Spend your profits. Keep your principal.</h2>
        <a href="/demo" className="textlink">
          Try the 60-second demo <ArrowUpRight size={16} />
        </a>
        <a href="/benchmarks" className="textlink">
          Benchmarks
        </a>
      </div>
      <div className="dashboard">
        <section className="panel balance">
          <div className="row">
            <h2>
              {sandbox ? 'Demo portfolio' : 'Finalized USDC balance'}{' '}
              <button
                aria-label={hidden ? 'Show balances' : 'Hide balances'}
                onClick={() => hide(!hidden)}
              >
                {hidden ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </h2>
            <span className="currency">USD</span>
          </div>
          <div className="total">{money(equity)}</div>
          <details className="limit">
            <summary>
              Estimated spending limit{' '}
              <b>
                {p?.risk_state === 'circuit_open' ? 'Paused' : money(s?.safe_spend_ceiling_usd)}
              </b>
            </summary>
            {s && p && (
              <>
                {' '}
                {[
                  ['Principal target', p.principal_floor_usd],
                  [
                    'Safety buffer',
                    Number(s.protected_threshold_usd) - Number(p.principal_floor_usd),
                  ],
                  ['Above target', s.harvestable_alpha_usd],
                  [
                    'Allocation at ' + percent(p.harvest_split_to_card_pct),
                    s.recommended_card_harvest_usd,
                  ],
                  ['Active card balances', p.available_card_usdc],
                  [
                    'Risk adjustment',
                    Number(s.safe_spend_ceiling_usd) -
                      Number(s.recommended_card_harvest_usd) -
                      Number(p.available_card_usdc),
                  ],
                ].map(([label, n]) => (
                  <div className="receiptLine row" key={label}>
                    <span>{label}</span>
                    <b>{money(n)}</b>
                  </div>
                ))}
                <p className="mt-2">
                  Planning estimate only. A top-up requires verified profit, available USDC and a
                  separate payment.
                </p>
              </>
            )}
          </details>
          <div className="actions">
            <button className="btn primary" onClick={() => navigate('bridge')}>
              <Plus size={18} />
              Add funds
            </button>
            <button className="btn" onClick={() => navigate('terminal')}>
              <ArrowLeftRight size={16} />
              Trade
            </button>
          </div>
          <div className="allocation">
            {equity > 0 &&
              [floor, threshold - floor, equity - threshold].map((n, i) => (
                <div key={i} style={{ flex: n, display: n > 0 ? 'block' : 'none' }} />
              ))}
          </div>
          <div className="parts">
            {[
              ['Principal', floor],
              ['Buffer', threshold - floor],
              ['Above target', equity - threshold],
            ].map(([name, value]) => (
              <div key={name}>
                <small>{name}</small>
                <strong>{money(value)}</strong>
              </div>
            ))}
          </div>
        </section>
        <section className="panel cardPanel">
          <div className="row">
            <h2>Virtual card</h2>
            <button className="textlink" onClick={() => navigate('vault')}>
              {card ? 'Manage' : 'Create card'}
              <ArrowUpRight size={15} />
            </button>
          </div>
          <VirtualCard card={card} />
          <div className="row">
            <span>{card?.frozen ? 'Frozen' : card?.status || 'No card issued'}</span>
            <strong>{card ? money(card.balance_usd) : ''}</strong>
          </div>
        </section>
        <Market client={client} trade={() => navigate('terminal')} />
        <section className="panel preferences">
          <div className="row">
            <h2>Spending rules</h2>
            <button
              className="iconbtn"
              aria-label="Edit spending rules"
              onClick={() => navigate('vault', 'rules')}
            >
              <SlidersHorizontal size={17} />
            </button>
          </div>
          {(
            [
              [Shield, 'Principal target', money(p?.principal_floor_usd), 'rules'],
              [ArrowUpRight, 'Card allocation', percent(p?.harvest_split_to_card_pct), 'rules'],
              [
                RefreshCw,
                'Auto-freeze',
                p?.auto_freeze_enabled ? percent(p.max_drawdown_pct) + ' drop' : p ? 'Off' : '—',
                'rules',
              ],
              [Coins, 'Pending buys', money(vault?.dca_accumulated_usd), 'dca'],
            ] as const
          ).map(([Icon, label, val, section]) => (
            <button className="pref" key={label} onClick={() => navigate('vault', section)}>
              <Icon size={17} />
              {label}
              <b>{val}</b>
              <ChevronRight size={15} />
            </button>
          ))}
        </section>
        <details className="panel inspect">
          <summary>
            <Wallet size={18} />
            Solana wallet lookup
            <ChevronRight size={17} />
          </summary>
          <form
            className="actions"
            onSubmit={(e) => {
              e.preventDefault();
              inspect();
            }}
          >
            <input
              aria-label="Solana address"
              value={address}
              onChange={(e) => {
                setAddress(e.target.value);
                setSnapshot(null);
              }}
              placeholder="Solana address"
            />
            <button className="btn" disabled={!address.trim() || busy}>
              {busy ? 'Checking…' : 'Check balance'}
            </button>
            {!wallet && (
              <button type="button" className="btn" onClick={connect}>
                Connect
              </button>
            )}
          </form>
          {error && <p role="alert">{error}</p>}
          {snapshot && (
            <p>
              Wallet value {money(snapshot.total_equity_usd)} · Estimated spending limit{' '}
              {money(snapshot.shield?.safe_spend_ceiling_usd)}
            </p>
          )}
        </details>
      </div>
    </>
  );
}
