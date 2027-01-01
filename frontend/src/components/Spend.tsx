import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, RotateCcw, Coffee, Check, ArrowRight } from 'lucide-react';
import { Brand, tabs } from './Navbar';
import { detectSolanaWallets } from '../lib/wallets';
import { instruction, sandbox, unit } from '../lib/smart';
import { accounts, cardBinding, earnIx, position, refillOperator } from '../lib/earn';
import { LendingDesk, SystemPanel } from './Desk';
const Trade = lazy(async () => ({ default: (await import('./TerminalView')).TerminalView }));
import { currentTool, ToolLinks, tools } from './StrategyNav';
import './Spend.css';
const Strategies = lazy(async () => ({ default: (await import('./Proof')).Demo }));

type Client = Awaited<ReturnType<typeof sandbox>>;
type Position = Awaited<ReturnType<typeof position>>;
type Status = {
  frozen?: boolean;
  stage: string;
  balance?: number;
  completed?: boolean;
  busy?: boolean;
};
const money = (n: number) => '$' + n.toFixed(2);
const amount = (n: number) =>
  (n / unit).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
async function post(data: object) {
  const r = await fetch('/api/devnet', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!r.ok) throw Error('Service unavailable. Try again shortly.');
  const json = await r.json();
  if (json.expired) throw Error('Session expired. Reconnect your test card.');
  return json;
}
function Feedback() {
  const [answer, set] = useState('');
  async function rate(rating: string) {
    set('Sending…');
    try {
      await post({ action: 'feedback', rating });
      set('Thanks for testing DenPay.');
    } catch {
      set('Could not send. Please retry.');
    }
  }
  return (
    <div className="qpoll">
      {answer && <p role="status">{answer}</p>}
      {(!answer || answer.startsWith('Could')) && (
        <>
          Was the refill easy to understand?
          <div>
            {['Easy', 'Unclear', 'Blocked'].map((label) => (
              <button key={label} onClick={() => rate(label.toLowerCase())}>
                {label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
function Card({ balance, label }: { balance?: number; label: string }) {
  return (
    <div className="qcard">
      <svg viewBox="0 0 400 240" aria-hidden="true">
        {Array.from({ length: 80 }, (_, i) => (
          <path
            key={i}
            d={`M${120 + i * 4} 270 Q ${450 - i} ${190 - i} ${300 + i * 2} -30`}
            fill="none"
            stroke="#142403"
            strokeWidth=".8"
          />
        ))}
      </svg>
      <div>
        <Brand />
        <b>{label}</b>
      </div>
      <div>
        <span>
          Card balance<strong>{balance === undefined ? '—' : money(balance)}</strong>
        </span>
        <i>••••</i>
      </div>
    </div>
  );
}
function Row({ name, value }: { name: string; value: string }) {
  return (
    <div className="qrow">
      <span>{name}</span>
      <b>{value}</b>
    </div>
  );
}
function QuickDemo() {
  const [stage, set] = useState(0);
  useEffect(() => {
    if (stage === 1 || stage === 2) {
      const id = setTimeout(() => set((s) => s + 1), stage === 1 ? 950 : 1150);
      return () => clearTimeout(id);
    }
  }, [stage]);
  return (
    <>
      <section>
        <Card label="Simulation" balance={stage === 0 || stage === 3 ? 10 : 0.9} />
        <Row name="Test deposit" value="20.00 USDC" />
        <Row name="Kamino receipts left" value={stage < 2 ? '9.70' : '0.32'} />
        <Row name="USDC in your vault" value={stage < 2 ? '10.30' : '19.68'} />
        <p>
          USDC stays in your vault. Vibed covers the card balance with separate sandbox credits.
        </p>
      </section>
      <section className="qaction">
        <small>Wallet-free demo</small>
        <h1 aria-live="polite">
          {['Buy a coffee.', 'Balance below $1.', 'Refilling your card…', 'Back to $10.'][stage]}
        </h1>
        {!stage ? (
          <>
            <p>
              We started you with 20 test USDC. The first $10 card load used 10.30 Kamino receipts,
              including the fee. Spend once to see what happens next.
            </p>
            <button className="qprimary" onClick={() => set(1)}>
              <Coffee size={20} />
              Spend $9.10
              <ArrowRight size={19} />
            </button>
          </>
        ) : (
          <>
            <Row name="Café purchase" value="−$9.10" />
            <Row name="Balance after purchase" value="$0.90" />
            {stage >= 2 && <Row name="Redeemed including $0.28 fee" value="9.38 USDC" />}
            {stage === 3 && (
              <>
                <Row name="Automatic top-up" value="+$9.10" />
                <a className="qprimary" href="/app">
                  Try on Devnet <ArrowUpRight size={18} />
                </a>
                <button className="qreset" onClick={() => set(0)}>
                  <RotateCcw size={15} /> Replay
                </button>
                <Feedback />
              </>
            )}
          </>
        )}
        <div className="qlinks">
          <a href="/#proof">View the recorded test ↗</a>
          <a href="/demo?step=transfer">Explore all nine steps ↗</a>
        </div>
      </section>
    </>
  );
}
function Dashboard({ page }: { page: string }) {
  const [client, setClient] = useState<Client>();
  const [data, setData] = useState<Position>();
  const [history, showHistory] = useState<{ type: string; amount: number; status: string }[]>();
  const [card, setCard] = useState<Status>({ stage: 'Off' });
  const [tab, select] = useState('Deposit');
  const [input, change] = useState('20');
  useEffect(() => {
    if (page === 'vault' || page === 'deposit') {
      select(page === 'vault' ? 'Spend' : 'Deposit');
      allow(false);
      notify('');
    }
  }, [page]);
  const [consent, allow] = useState(false);
  const [busy, lock] = useState(false);
  const [notice, notify] = useState('');
  const [sig, record] = useState('');
  const [wallet, setWallet] = useState(0);
  const provider = useRef<any>(null);
  const token = useRef('');
  const [tick, advance] = useState(0);
  const wallets = detectSolanaWallets().filter((w) => w.installed);
  useEffect(() => {
    if (!client) return;
    const wallet = provider.current;
    const reset = () => location.reload();
    wallet.on?.('accountChanged', reset);
    wallet.on?.('disconnect', reset);
    return () => {
      wallet.removeListener?.('accountChanged', reset);
      wallet.removeListener?.('disconnect', reset);
    };
  }, [client]);
  const n = Math.round(Number(input) * unit);
  const active = !!data && data.expiry > Date.now() / 1000 && data.operator.equals(refillOperator);
  const valid = /^\d+(\.\d{1,6})?$/.test(input) && Number.isSafeInteger(n) && n > 0;
  const address = client?.owner.toBase58();
  const cash = data?.cash || 0,
    shares = data?.shares || 0;
  const room = 20 * unit - (data?.day === Math.floor(Date.now() / 86400000) ? data.used : 0);
  async function refresh(c: Client) {
    const pos = await position(c.rpc, c.owner);
    setData(pos);
    if (pos) setWallet(pos.wallet);
    else {
      const w = await c.rpc.getAccountInfo(accounts(c.owner).wallet);
      setWallet(w ? Number(w.data.readBigUInt64LE(64)) : 0);
    }
    return pos;
  }
  async function session(c: Client) {
    const address = c.owner.toBase58();
    const challenge = await post({ action: 'challenge', address });
    const message = [
      'denpay.rbexp.com',
      'Open a 1-hour Vibed Sandbox session to view, freeze or unfreeze your test card and request a $9.10 test purchase.',
      'No transfer or mainnet access.',
      address,
      challenge.token,
    ].join('\n');
    if (message !== challenge.message) throw Error('Unexpected login request.');
    const result = await provider.current.signMessage(new TextEncoder().encode(message), 'utf8');
    const signature = btoa(String.fromCharCode(...(result.signature ?? result)));
    token.current = (
      await post({ action: 'login', address, token: challenge.token, signature })
    ).token;
  }
  async function call(c: Client, action: string) {
    const result = await post({ action, address: c.owner.toBase58(), token: token.current });
    setCard(result);
    if (action === 'spend') showHistory(undefined);
  }
  useEffect(() => {
    if (!client || !token.current || busy || !active || card.completed) return;
    const id = setTimeout(
      async () => {
        try {
          await call(client, 'status');
          await refresh(client);
        } catch (e) {
          notify((e as Error).message);
          token.current = '';
        }
        advance((v) => v + 1);
      },
      card.busy ? 3500 : 15000,
    );
    return () => clearTimeout(id);
  }, [client, busy, tick, active, card.busy, card.completed]);
  async function run(action: string, adapter?: any) {
    lock(true);
    notify('');
    record('');
    try {
      if (action === 'connect') {
        if (!adapter)
          throw Error('Open this page in Phantom, Solflare or Backpack with Devnet selected.');
        provider.current = adapter;
        const c = await sandbox(adapter);
        setClient(c);
        await refresh(c);
        return;
      }
      if (!client) return;
      const { owner, rpc } = client;
      if (['history', 'freeze', 'unfreeze'].includes(action)) {
        if (!token.current) await session(client);
        const result = await post({ action, address, token: token.current });
        if (!result.transactions) {
          notify('No sandbox card yet. Enable refills after depositing.');
          return;
        }
        setCard(result);
        showHistory(result.transactions);
        return;
      }
      const p = await refresh(client);
      if (action === 'refresh') return;
      if (action === 'spend') {
        await call(client, 'spend');
        return;
      }
      if (action === 'resume') {
        await session(client);
        await call(client, 'start');
        return;
      }
      const ixs = [];
      const enable = action === 'enable' || (action === 'deposit' && consent && !active);
      if (enable) {
        await session(client);
        const pilot = await post({ action: 'available', address, token: token.current });
        if (pilot.full) throw Error('Card pilot full. Uncheck refills to deposit without a card.');
        if (pilot.completed)
          throw Error(
            'This wallet already completed the card test. You can still deposit without refills.',
          );
      }
      if (action === 'deposit') {
        if (!valid || n > wallet) throw Error('Check your wallet balance.');
        if (!p) {
          if (!(await rpc.getAccountInfo(client.state)))
            ixs.push(await instruction(owner, ['open']));
          ixs.push(await earnIx(owner, owner, 'open_earn'));
        }
        ixs.push(await earnIx(owner, owner, 'supply_usdc', n, n));
      }
      if (enable) {
        ixs.push(
          await earnIx(
            owner,
            owner,
            'enable_card',
            refillOperator.toBytes(),
            await cardBinding(owner),
            10 * unit,
            unit,
            20 * unit,
            Math.floor(Date.now() / 1000) + 3600,
          ),
        );
      }
      if (action === 'stop' || (action === 'withdraw' && p?.expiry))
        ixs.push(await earnIx(owner, owner, 'revoke_card'));
      if (action === 'withdraw' && p) {
        if (p.cash) ixs.push(await earnIx(owner, owner, 'release_usdc', p.cash));
        if (p.shares) ixs.push(await earnIx(owner, owner, 'redeem_usdc', p.shares, p.shares));
      }
      record(await client.submit(ixs));
      await refresh(client);
      allow(false);
      if (action === 'withdraw' || action === 'stop') {
        token.current = '';
        setCard({ stage: 'Off' });
      }
      if (enable) {
        select('Spend');
        await call(client, 'start');
      } else if (action === 'deposit') {
        notify('Deposit confirmed.');
        if (active && token.current) await call(client, 'start');
      } else
        notify(action === 'withdraw' ? 'Returned to your wallet.' : 'Automatic refills stopped.');
    } catch (e) {
      if ((e as Error).message.includes('Session expired')) token.current = '';
      notify((e as Error).message.split('\n')[0].slice(0, 145));
    } finally {
      lock(false);
    }
  }
  const permission = (
    <label className="qconsent">
      <input type="checkbox" checked={consent} onChange={(e) => allow(e.target.checked)} />
      <span>
        Enable automatic refills for one hour. Below $1, restore the card to $10. This can use
        principal, up to 20 USDC per UTC day including a 3% fee rounded up to cents.
      </span>
    </label>
  );
  return (
    <>
      <section>
        <Card label={card.frozen ? 'Sandbox · Frozen' : 'Vibed Sandbox'} balance={card.balance} />
        <Row name="Wallet USDC" value={client ? amount(wallet) : '—'} />
        <Row name="Kamino receipts" value={client ? amount(shares) : '—'} />
        <Row name="Vault USDC" value={client ? amount(cash) : '—'} />
        <p>
          Redemptions stay in your vault. Card loads use separate test credits. No real purchases or
          guaranteed returns.
        </p>
        {client && page === 'vault' && (
          <>
            <div className="qlinks">
              <button disabled={busy || card.busy} onClick={() => run('history')}>
                {history ? 'Refresh transactions' : 'View card & transactions'}
              </button>
              {history && (
                <button
                  disabled={busy || card.busy}
                  onClick={() => run(card.frozen ? 'unfreeze' : 'freeze')}
                >
                  {card.frozen ? 'Unfreeze test card' : 'Freeze test card'}
                </button>
              )}
            </div>
            {history?.map((t, i) => (
              <Row
                key={i}
                name={t.type + ' · ' + t.status}
                value={(t.amount < 0 ? '−' : '+') + money(Math.abs(t.amount))}
              />
            ))}
          </>
        )}
        {active && (
          <p>
            Refills are enabled. Disconnecting leaves them on until the permission expires. Stop
            them under Spend.
          </p>
        )}
        {!!data?.pending && (
          <p role="status">
            A refill is pending. Wait for confirmation before changing permissions. You can still
            withdraw your own tokens.
          </p>
        )}
        {client && (
          <div className="qlinks">
            <button disabled={busy} onClick={() => run('refresh')}>
              Refresh
            </button>
            <button onClick={() => location.reload()}>
              Disconnect {address?.slice(0, 4)}…{address?.slice(-4)}
            </button>
          </div>
        )}
      </section>
      <section className="qaction">
        <small>Solana Devnet · test funds only</small>
        {!client ? (
          <>
            <h1>
              Deposit USDC.
              <br />
              Spend by card.
            </h1>
            <p>
              Connect a Devnet wallet with test SOL for fees and 20 test USDC for the full refill
              example.
            </p>
            {wallets.length ? (
              wallets.map((w) => (
                <button
                  key={w.id}
                  disabled={busy}
                  className="qprimary"
                  onClick={() => run('connect', w.provider)}
                >
                  Connect {w.name}
                  <ArrowRight size={18} />
                </button>
              ))
            ) : (
              <>
                <a className="qprimary" href="/demo">
                  Try without a wallet <ArrowRight size={18} />
                </a>
                <p>To connect, open this page in Phantom, Solflare or Backpack on Devnet.</p>
              </>
            )}
          </>
        ) : (
          <>
            <div className="qtabs">
              {['Deposit', 'Spend', 'Withdraw'].map((t) => (
                <button
                  disabled={busy}
                  aria-pressed={tab === t}
                  key={t}
                  onClick={() => {
                    select(t);
                    notify('');
                    allow(false);
                  }}
                >
                  {t}
                </button>
              ))}
            </div>
            {tab === 'Deposit' ? (
              <>
                <label className="qinput">
                  <input
                    aria-label="USDC amount"
                    inputMode="decimal"
                    value={input}
                    onChange={(e) => change(e.target.value)}
                  />{' '}
                  USDC
                </label>
                <p>
                  The first card load redeems 10.30 USDC from Kamino. Refilling after a $9.10
                  purchase takes another 9.38 USDC.
                </p>
                {!active && permission}
                <button
                  className="qprimary"
                  disabled={
                    busy ||
                    !valid ||
                    n > wallet ||
                    (consent && (shares + n < 10300000 || !!data?.pending))
                  }
                  onClick={() => run('deposit')}
                >
                  {n > wallet
                    ? 'Insufficient test USDC'
                    : consent
                      ? 'Deposit & enable refills'
                      : 'Deposit USDC'}
                </button>
              </>
            ) : tab === 'Spend' ? (
              <>
                <h1>Test a purchase.</h1>
                {!active ? (
                  <>
                    {permission}
                    <button
                      className="qprimary"
                      disabled={busy || !consent || shares < 10300000 || !!data?.pending}
                      onClick={() => run('enable')}
                    >
                      {shares < 10300000 ? 'Deposit 10.30 USDC first' : 'Enable refills'}
                    </button>
                  </>
                ) : (
                  <>
                    <p aria-live="polite">
                      {card.stage} · {amount(room)} USDC of daily allowance left. Permission ends at{' '}
                      {new Date(data!.expiry * 1000).toLocaleTimeString()}.
                    </p>
                    {card.frozen ? (
                      <p>Card frozen. Open Cards and view transactions to unfreeze it.</p>
                    ) : card.completed ? (
                      <p>
                        <Check size={18} /> Test purchase complete. The card returned to $10.
                      </p>
                    ) : !token.current || ['Off', 'Check pending'].includes(card.stage) ? (
                      <button className="qprimary" disabled={busy} onClick={() => run('resume')}>
                        Reconnect test card
                      </button>
                    ) : (
                      <button
                        className="qprimary"
                        disabled={
                          busy ||
                          card.busy ||
                          card.stage !== 'Ready' ||
                          card.balance !== 10 ||
                          shares < 9380000 ||
                          room < 9380000
                        }
                        onClick={() => run('spend')}
                      >
                        {card.busy
                          ? 'Processing…'
                          : shares < 9380000
                            ? 'Need 9.38 receipts to refill'
                            : room < 9380000
                              ? 'Daily limit reached'
                              : 'Spend $9.10 at the café'}
                      </button>
                    )}
                    <button className="qreset" disabled={busy} onClick={() => run('stop')}>
                      Stop automatic refills
                    </button>
                  </>
                )}
              </>
            ) : (
              <>
                <h1>Return to wallet.</h1>
                <p>
                  Stop refills, redeem all {amount(shares)} receipts and return the proceeds plus{' '}
                  {amount(cash)} vault USDC to your connected wallet. The sandbox card is separate.
                </p>
                <button
                  className="qprimary"
                  disabled={busy || (!shares && !cash)}
                  onClick={() => run('withdraw')}
                >
                  Withdraw all
                </button>
              </>
            )}
          </>
        )}
        <div role="status">{busy ? 'Waiting for confirmation…' : notice}</div>
        {sig && (
          <a href={'https://explorer.solana.com/tx/' + sig + '?cluster=devnet'}>
            View confirmed transaction ↗
          </a>
        )}
        <div className="qlinks">
          <a href="https://faucet.circle.com/" target="_blank" rel="noreferrer">
            Test USDC ↗
          </a>
          <a href="https://faucet.solana.com/" target="_blank" rel="noreferrer">
            Devnet SOL ↗
          </a>
          <a href="/#proof">Recorded test ↗</a>
        </div>
        <p>
          Limited pilot · 10 wallets, one café purchase per wallet. Test card issuance is sponsored.
        </p>
      </section>
    </>
  );
}
export default function Spend() {
  const demo = location.pathname.replace(/\/$/, '') === '/demo';
  const [page, setPage] = useState(location.hash.slice(1) || 'overview');
  const [tool, setTool] = useState(currentTool);
  const [last, remember] = useState(tool);
  useEffect(() => {
    function navigate() {
      setPage(location.hash.slice(1) || 'overview');
      const next = currentTool();
      if (next >= 0) remember(next);
      setTool(next);
      window.scrollTo(0, 0);
    }
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);
  const advanced = !demo && tool >= 0;
  const active =
    tool === 0 ? 'bridge' : advanced ? 'advanced' : page === 'deposit' ? 'overview' : page;
  const basic = !advanced && !['telemetry', 'terminal', 'lending'].includes(page);
  return (
    <div className={demo ? 'quick' : 'quick accountShell'}>
      <header>
        <a href="/">
          <Brand />
        </a>
        <a href={demo ? '/app' : '/demo'}>{demo ? 'Open Devnet app' : 'Wallet-free demo'} ↗</a>
      </header>
      {demo ? (
        <main>
          <QuickDemo />
        </main>
      ) : (
        <>
          <nav className="deskNav" aria-label="Main">
            {tabs.map(([id, label, Icon]) => (
              <a key={id} href={'#' + id} aria-current={active === id ? 'page' : undefined}>
                <Icon size={17} />
                {label}
              </a>
            ))}
            <a
              href={'#' + (last > 0 ? tools[last][0] : 'advanced')}
              aria-current={active === 'advanced' ? 'page' : undefined}
            >
              Advanced
            </a>
          </nav>
          <div hidden={!basic}>
            {page === 'vault' && (
              <div className="cardTools">
                <b>Vibed Sandbox</b>
                <a href="#purchase">Test payment</a>
                <a href="#dca">Spend to DCA</a>
                <a href="#risk">Crash Shield</a>
              </div>
            )}
            <main className="basicAccount">
              <Dashboard page={page} />
            </main>
            <ToolLinks selected={-1} />
          </div>
          {page === 'terminal' && (
            <main className="desk tradeDesk">
              <div className="row">
                <h1>Trade</h1>
                <span>Vibed market data · Paper orders</span>
              </div>
              <Suspense fallback={<p>Loading markets…</p>}>
                <Trade />
              </Suspense>
            </main>
          )}
          {page === 'telemetry' && <SystemPanel />}
          <div hidden={page !== 'lending'}>
            <LendingDesk />
          </div>
          {last >= 0 && (
            <div hidden={!advanced}>
              <Suspense
                fallback={
                  <div className="strategyLoading" role="status">
                    Loading advanced tools…
                  </div>
                }
              >
                <Strategies tool={last} />
              </Suspense>
            </div>
          )}
        </>
      )}
    </div>
  );
}
