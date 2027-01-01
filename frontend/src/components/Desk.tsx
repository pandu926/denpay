import { useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import { proof } from '../lib/earnProof';
import { RefreshCw } from 'lucide-react';

export function SystemPanel() {
  const [info, set] = useState<any>();
  const [failed, error] = useState(false);
  const [busy, lock] = useState(false);
  async function read() {
    lock(true);
    error(false);
    try {
      set(await apiRequest('/readyz'));
    } catch {
      error(true);
      set(null);
    } finally {
      lock(false);
    }
  }
  useEffect(() => {
    read();
  }, []);
  return (
    <main className="desk">
      <div className="row">
        <h1>System</h1>
        <button className="btn" disabled={busy} onClick={read}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>
      {failed && <p role="alert">Unable to read server status.</p>}
      <div className="deskGrid">
        <section className="panel">
          <h2>Server status</h2>
          {Object.entries({
            API: info?.status,
            Database: info?.database,
            Solana: info?.network,
            Vibed: info?.vibed_mode,
            'Mainnet transactions': info?.mainnet_transactions === false ? 'Disabled' : '—',
          }).map(([k, v]) => (
            <div key={k} className="qrow">
              {k}
              <b>{v ?? '—'}</b>
            </div>
          ))}
        </section>
        <section className="panel">
          <h2>Recorded Devnet transactions</h2>
          {[
            ['Deposit', proof.deposit],
            ['First load', proof.initial],
            ['Refill', proof.refill],
            ['Confirmation', proof.confirm],
          ].map(([label, tx]) => (
            <a
              className="qrow"
              key={tx}
              target="_blank"
              rel="noreferrer"
              href={'https://explorer.solana.com/tx/' + tx + '?cluster=devnet'}
            >
              {label}
              <b>
                {tx.slice(0, 7)}…{tx.slice(-5)} ↗
              </b>
            </a>
          ))}
          <a className="textlink mt-5" href="/benchmarks">
            View benchmark results ↗
          </a>
        </section>
      </div>
    </main>
  );
}

export function LendingDesk() {
  const [rates, set] = useState<any>();
  const [retry, again] = useState(0);
  const [error, fail] = useState(false);
  const [position, save] = useState({ supplied: 900, debt: 100, cash: 420 });
  const [action, choose] = useState('Supply');
  const [input, change] = useState('50');
  const [msg, report] = useState('');
  useEffect(() => {
    let active = true;
    fail(false);
    apiRequest('/api/lending/market')
      .then((v) => {
        if (active) set(v);
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [retry]);
  const n = Math.round(Number(input) * 100) / 100;
  const round = (n: number) => Math.round(n * 100) / 100;
  const next = {
    supplied: round(position.supplied + (action === 'Supply' ? n : action === 'Withdraw' ? -n : 0)),
    debt: round(position.debt + (action === 'Borrow' ? n : action === 'Repay' ? -n : 0)),
    cash: round(position.cash + (['Supply', 'Repay'].includes(action) ? -n : n)),
  };
  const invalid =
    !/^\d+(\.\d{1,2})?$/.test(input) || !Number.isFinite(n) || n <= 0
      ? 'Enter a valid amount.'
      : next.cash < 0
        ? 'Insufficient simulated cash.'
        : next.supplied < 0
          ? 'Exceeds your supply.'
          : next.debt < 0
            ? 'Exceeds the outstanding loan.'
            : next.debt > 0 &&
                next.debt + (action === 'Borrow' ? 0.01 * n : 0) >= 0.3 * next.supplied
              ? 'At or above the 30% LTV limit.'
              : '';
  const percent = (n: number) => (n * 100).toFixed(2) + '%';
  return (
    <main className="desk lend">
      <div className="row">
        <h1>Kamino</h1>
        <a className="textlink" href="#deposit">
          Deposit Devnet USDC ↗
        </a>
      </div>
      <p>
        Simulate a SOL-backed USDC loan in dollar amounts. Market rates are for reference. The
        Devnet deposit is separate.
      </p>
      <div className="deskGrid">
        <section className="panel">
          <div className="qtabs">
            {['Supply', 'Withdraw', 'Borrow', 'Repay'].map((s) => (
              <button
                key={s}
                onClick={() => {
                  choose(s);
                  report('');
                }}
                aria-pressed={s === action}
              >
                {s}
              </button>
            ))}
          </div>
          <label className="qinput">
            <input
              aria-label="Amount in USD"
              value={input}
              inputMode="decimal"
              onChange={(e) => {
                change(e.target.value);
                report('');
              }}
            />
            USD
          </label>
          <div className="qrow">
            Asset<b>{['Supply', 'Withdraw'].includes(action) ? 'SOL' : 'USDC'}</b>
          </div>
          <div className="qrow">
            LTV after {action.toLowerCase()}
            <b>{invalid ? '—' : percent(next.supplied ? next.debt / next.supplied : 0)}</b>
          </div>
          <button
            className="qprimary"
            disabled={!!invalid}
            onClick={() => {
              save(next);
              report(action + ' simulated for $' + n.toFixed(2));
            }}
          >
            Simulate {action.toLowerCase()}
          </button>
          <p role="status">{msg || invalid}</p>
        </section>
        <section className="panel">
          <div className="row">
            <h2>Simulated position</h2>
            <button
              onClick={() => {
                save({ supplied: 900, debt: 100, cash: 420 });
                report('');
              }}
            >
              Reset
            </button>
          </div>
          {Object.entries({
            'SOL collateral': position.supplied,
            'USDC debt': position.debt,
            'Wallet USDC': position.cash,
          }).map(([label, v]) => (
            <div key={label} className="qrow">
              {label}
              <b>${v.toFixed(2)}</b>
            </div>
          ))}
          <div className="qrow">
            Current LTV<b>{percent(position.supplied ? position.debt / position.supplied : 0)}</b>
          </div>
          <div className="qrow">
            Supply APY · SOL<b>{rates ? percent(+rates.SOL.supply) : '—'}</b>
          </div>
          <div className="qrow">
            Borrow APY · USDC<b>{rates ? percent(+rates.USDC.borrow) : '—'}</b>
          </div>
          {error && <button onClick={() => again((v) => v + 1)}>Retry rates</button>}
        </section>
      </div>
    </main>
  );
}
