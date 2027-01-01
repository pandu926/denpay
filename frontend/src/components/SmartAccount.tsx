import { useState } from 'react';
import DevnetEarn from './DevnetEarn';
import { Brand } from './Navbar';
import { sandbox, unit, type Call } from '../lib/smart';

type Client = Awaited<ReturnType<typeof sandbox>>;
type State = Awaited<ReturnType<Client['read']>>;
const local = ['localhost', '127.0.0.1'].includes(location.hostname);
const usd = (n: number) =>
  (n / unit).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
const labels = ['Refill below', 'Card target', 'Per refill', 'Daily limit'];
export default function SmartAccount() {
  return local && location.search === '?local' ? <Simulator /> : <DevnetEarn local={local} />;
}

function Simulator() {
  const [client, setClient] = useState<Client>();
  const [state, setState] = useState<State>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [signature, setSignature] = useState('');
  const [rules, setRules] = useState(['50', '200', '210', '500']);
  const [strict, setStrict] = useState(true);
  const [amount, setAmount] = useState('1000');
  const values = rules.map((n) => Math.round(Number(n) * unit));
  const size = Math.round(Number(amount) * unit);
  const valid = size > 0 && Number.isSafeInteger(size) && /^\d+(\.\d{1,6})?$/.test(amount);
  const policyValid =
    values.every((n) => n > 0 && n <= 10000 * unit) &&
    values[0] < values[1] &&
    values[2] <= values[3];
  async function run(...calls: Call[]) {
    setBusy(true);
    setNotice('');
    try {
      let c = client;
      if (!c) {
        c = await sandbox();
        setClient(c);
      }
      if (calls.length) setSignature(await c.send(...calls));
      const next = await c.read();
      setState(next);
      if (next && next.target) {
        setStrict(next.yieldOnly);
        setRules(
          [next.threshold, next.target, next.perRefill, next.daily].map((n) => String(n / unit)),
        );
      }
      if (next && calls[0]?.[0] === 'purchase') {
        setNotice(
          next.card === next.target
            ? 'Purchase confirmed. Card refilled.'
            : next.card < next.threshold
              ? 'Purchase confirmed. Refill blocked by limits or available funds.'
              : 'Purchase confirmed.',
        );
      }
    } catch (error) {
      const msg = String(error);
      setNotice(
        msg.includes('0x1771')
          ? 'Refill blocked. Check the threshold, limits and available funds.'
          : msg.includes('Failed to fetch')
            ? 'Start smart-account/local.sh on this computer.'
            : msg.split('\n')[0].slice(0, 170),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="proof">
      <header className="proofHeader">
        <a href="/">
          <Brand />
        </a>
        <nav>
          <a href="/demo">Demo</a>
          <span className="text-[var(--lime)]">Local · Sandbox</span>
        </nav>
      </header>
      <main>
        <section className="proofIntro mb-7">
          <h1>Smart account</h1>
          <p>
            Test USDC only. Earnings and card purchases are simulated. No Kamino or Vibed funds
            move.
          </p>
        </section>
        <fieldset disabled={busy} className="min-w-0">
          {!client ? (
            <div className="panel flex flex-wrap items-center gap-4">
              <button className="btn primary" onClick={() => run()}>
                Start local session
              </button>
              <p>Uses a temporary wallet. Reloading ends this session.</p>
              <a className="textlink" href="/smart-account">
                Switch to Devnet
              </a>
            </div>
          ) : !state ? (
            <button className="btn primary" onClick={() => run(['open'])}>
              Open vault · Receive 10,000 test USDC
            </button>
          ) : (
            <>
              <div className="grid gap-4 md:grid-cols-2">
                <section className="panel">
                  <div className="row">
                    <h2>Vault balance</h2>
                    <button className="textlink" onClick={() => run()}>
                      Refresh
                    </button>
                  </div>
                  <div className="text-4xl tracking-tight my-5">
                    {usd(state.balance)} <small>USDC</small>
                  </div>
                  {(
                    [
                      ['Earn principal', state.principal],
                      ['Simulated yield', state.profit],
                      ['Card balance', state.card],
                      ['Fees paid', state.fees],
                      ['Wallet', state.wallet],
                    ] as const
                  ).map(([k, v]) => (
                    <div key={k} className="row receiptLine">
                      <span>{k}</span>
                      <b>{usd(v)}</b>
                    </div>
                  ))}
                  <label className="block my-4 text-sm">
                    Amount · test USDC
                    <input
                      className="block bg-black/20 rounded-lg p-3 w-full mt-2"
                      value={amount}
                      inputMode="decimal"
                      onChange={(e) => setAmount(e.target.value)}
                    />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      className="btn primary"
                      disabled={!valid || size > state.wallet}
                      onClick={() => run(['deposit', size])}
                    >
                      Deposit to Earn
                    </button>
                    <button
                      className="btn"
                      disabled={!valid || size > state.balance}
                      onClick={() => run(['withdraw', size])}
                    >
                      Withdraw
                    </button>
                    <button
                      className="btn"
                      disabled={!valid || state.paused || size > state.card}
                      onClick={() => run(['purchase', size, state.sequence])}
                    >
                      Test purchase
                    </button>
                    <button
                      className="btn"
                      disabled={!state.principal}
                      onClick={() => run(['mock_yield', 25 * unit])}
                    >
                      Simulate +25 yield
                    </button>
                    <button
                      className="btn"
                      disabled={!state.principal}
                      onClick={() => run(['settle'])}
                    >
                      Settle yield
                    </button>
                    <button
                      className="btn"
                      disabled={!state.balance}
                      onClick={() => run(['exit_vault'])}
                    >
                      Withdraw all
                    </button>
                  </div>
                  <p className="mt-4 text-sm">
                    Simulated 5% APR on principal. Yield updates on settlement or a balance change.
                  </p>
                  <p className="mt-4 text-sm">
                    Withdrawals use earnings first, then principal, then the card balance.
                  </p>
                </section>
                <section className="panel">
                  <div className="row">
                    <h2>Auto-refill</h2>
                    <small>
                      {state.paused ? 'Paused' : state.yieldOnly ? 'Yield only' : 'Flexible'}
                    </small>
                  </div>
                  <p className="my-4 text-sm">
                    Deposits, yield settlement and purchases trigger a balance check. Limits include
                    a simulated 3% fee.
                  </p>
                  <div className="grid grid-cols-2 gap-4">
                    {labels.map((label, i) => (
                      <label className="text-sm" key={label}>
                        {label}
                        <input
                          type="number"
                          min="1"
                          max="10000"
                          value={rules[i]}
                          onChange={(e) =>
                            setRules(rules.map((r, j) => (i === j ? e.target.value : r)))
                          }
                          className="block bg-black/20 rounded-lg p-3 w-full mt-2"
                        />
                      </label>
                    ))}
                  </div>
                  <label className="flex items-center gap-2 my-5 text-sm">
                    <input
                      type="checkbox"
                      checked={!strict}
                      onChange={(e) => setStrict(!e.target.checked)}
                    />
                    Allow principal when earnings fall short
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      className="btn primary"
                      disabled={!policyValid}
                      onClick={() => run(['configure', ...values, strict])}
                    >
                      {state.paused ? 'Enable rules' : 'Save rules'}
                    </button>
                    <button
                      className="btn"
                      disabled={state.paused || state.card >= state.threshold}
                      onClick={() => run(['refill'])}
                    >
                      Refill now
                    </button>
                    <button className="btn" disabled={state.paused} onClick={() => run(['pause'])}>
                      Pause
                    </button>
                  </div>
                  <p className="mt-5 text-sm">
                    Refilled today incl. fees ·{' '}
                    {usd(state.day === Math.floor(Date.now() / 86400000) ? state.used : 0)} /{' '}
                    {usd(state.daily)} USDC
                  </p>
                  {state.target > 0 && (
                    <p className="mt-2 text-sm">
                      Saved rules · Below {usd(state.threshold)} → {usd(state.target)} · Max{' '}
                      {usd(state.perRefill)} per refill
                    </p>
                  )}
                </section>
              </div>
            </>
          )}
        </fieldset>
        <p className="my-4 text-sm" role="status">
          {busy ? 'Waiting for confirmation…' : notice}
        </p>
        {client && (
          <div className="break-all text-xs text-[var(--sub)]">
            Vault · {client.state.toBase58()}{' '}
            {signature && <div className="mt-2">Last transaction · {signature}</div>}
          </div>
        )}
      </main>
    </div>
  );
}
