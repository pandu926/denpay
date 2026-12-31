import { useEffect, useState } from 'react';
import { ArrowUpRight, RefreshCw, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  verifyTransaction,
  allocation,
  assets,
  type Asset,
  type Intent,
  type Operation,
  type Position,
  type Prepared,
} from '../lib/lending';
import type { VersionedTransaction } from '@solana/web3.js';

type Rates = Record<Asset, { supply: string; borrow: string; ltv: string; price: string }> & {
  checked: string;
};
type Account = {
  wallet: string;
  position: Position;
  warning: boolean;
  cap: string;
  interest: string;
  telegram: boolean;
  watch: null | { freeze_cards: boolean; last_checked: string | null; last_error: boolean };
  sale: null | { signature: string; profit: string; repaid: boolean };
};
type Props = {
  wallet: string | null;
  provider: any;
  connect: () => void;
  cards: any[];
  sandbox: boolean;
};
type Review = { tx: VersionedTransaction; created: number; intent: Intent; estimate: string };
type Receipt = {
  signature: string;
  intent: Intent;
  status: string;
  profit_signature?: string;
  topup?: string;
};
const operations = { deposit: 'Supply', withdraw: 'Withdraw', borrow: 'Borrow', repay: 'Repay' };
const usd = (n: unknown) =>
  n == null ? '—' : Number(n).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const pct = (n: unknown) => (n == null ? '—' : (100 * Number(n)).toFixed(2) + '%');
const post = <T,>(path: string, body: unknown) =>
  apiRequest<T>('/api/lending/' + path, { method: 'POST', body: JSON.stringify(body) });
function Line({ name, value }: { name: string; value: string }) {
  return (
    <div className="row receiptLine">
      <span>{name}</span>
      <b>{value}</b>
    </div>
  );
}
function loadReceipt(key: string): Receipt | null {
  try {
    return JSON.parse(sessionStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}
export default function LendingView({ wallet, provider, connect, cards, sandbox }: Props) {
  const [rates, setRates] = useState<Rates>();
  const [account, setAccount] = useState<Account>();
  const [op, setOp] = useState<Operation>('deposit');
  const [asset, setAsset] = useState<Asset>('USDC');
  const [profitRef, reference] = useState<string>();
  const [amount, edit] = useState('');
  const [refresh, reload] = useState(0);
  const [loadError, fail] = useState('');
  const [err, error] = useState('');
  const [busy, working] = useState(false);
  const [review, setReview] = useState<Review>();
  const key = 'denpay-lending-' + wallet;
  const [receipt, save] = useState<Receipt | null>(() => loadReceipt(key));
  const [payment, setPayment] = useState('');
  const [example, setExample] = useState('1000');
  const [shock, drop] = useState(25);
  const [exampleDebt, changeDebt] = useState('100');
  const [income, changeIncome] = useState('100');
  const [pause, setPause] = useState(false);
  useEffect(() => {
    let active = true;
    async function read() {
      const [market, acct] = await Promise.allSettled([
        apiRequest<Rates>('/api/lending/market'),
        wallet ? apiRequest<Account>('/api/lending/account') : Promise.resolve(null),
      ]);
      if (!active) return;
      const errors = [];
      if (market.status === 'fulfilled') setRates(market.value);
      else {
        setRates(undefined);
        errors.push('Market rates unavailable.');
      }
      if (acct.status === 'fulfilled' && acct.value?.wallet === wallet) setAccount(acct.value);
      else if (wallet) {
        setAccount(undefined);
        errors.push(
          acct.status === 'rejected' ? acct.reason.message : 'Wallet changed. Reconnect.',
        );
      }
      fail(errors.join(' '));
    }
    read();
    const id = setInterval(read, 60000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [wallet, refresh]);
  useEffect(() => {
    if (!review) return;
    const timer = setTimeout(() => {
      setReview(undefined);
      error('Review expired. Refresh the transaction before signing.');
    }, 35000);
    return () => clearTimeout(timer);
  }, [review]);
  useEffect(() => {
    if (!wallet || !receipt || receipt.status !== 'pending' || pause) return;
    let active = true,
      tries = 0;
    let timer: number;
    async function check() {
      if (!receipt) return;
      try {
        const { status, topup } = await post<{ status: string; topup?: string }>('status', {
          signature: receipt.signature,
          intent: receipt.intent,
          profit_signature: receipt.profit_signature,
        });
        if (!active) return;
        if (status !== 'pending') {
          const next = { ...receipt, status, topup };
          save(next);
          sessionStorage.setItem(key, JSON.stringify(next));
          reload((x) => x + 1);
          return;
        }
      } catch {
        /* Keep the receipt even if RPC polling fails. */
      }
      if (!active) return;
      if (++tries < 20) timer = window.setTimeout(check, 3000);
      else setPause(true);
    }
    check();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [receipt, wallet, pause, key]);
  const position = account?.position;
  const pending = receipt?.status === 'pending';
  const locked = busy || pending;
  const cash = Number(amount);
  const valid =
    /^\d+(\.\d+)?$/.test(amount) &&
    cash > 0 &&
    cash <= 1e8 &&
    (amount.split('.')[1]?.length || 0) <= assets[asset].decimals;
  const holding = position?.deposits.find((x) => x.asset === asset);
  const blocked =
    op === 'borrow' &&
    (account?.warning ||
      !position?.supported ||
      !Number(position.supply) ||
      position?.deposits.some((d) => d.asset === 'USDC'));
  const preview =
    op === 'borrow' && position && rates && valid && Number(position.supply) > 0
      ? (Number(position.debt) + cash * Number(rates.USDC.price) * 1.01) / Number(position.supply)
      : null;
  function change(action: Operation, token: Asset, value = '') {
    setReview(undefined);
    reference(undefined);
    setOp(action);
    setAsset(action === 'repay' || action === 'borrow' ? 'USDC' : token);
    edit(value);
    error('');
  }
  function jump(action: Operation, value: string) {
    change(action, 'USDC', value);
    if (action === 'repay') reference(sale?.signature);
    document.querySelector('.lendOrder')?.scrollIntoView({ block: 'center' });
  }
  async function run(fn: () => Promise<void>) {
    working(true);
    error('');
    try {
      await fn();
    } catch (e: any) {
      error(e.message || 'Unable to complete request.');
    } finally {
      working(false);
    }
  }
  async function prepare() {
    if (!wallet || !valid || locked || !account) return;
    if (provider?.publicKey?.toString() !== wallet || !provider?.signAndSendTransaction)
      throw Error('Use a connected wallet with sign-and-send support.');
    const intent = { operation: op, amount, asset, wallet };
    const result = await post<Prepared>('prepare', intent);
    const tx = verifyTransaction(intent, result);
    setReview({ tx, created: Date.now(), intent, estimate: result.riskEstimate });
  }
  async function sign() {
    if (!review || locked) return;
    setReview(undefined);
    if (
      !wallet ||
      provider?.publicKey?.toString() !== wallet ||
      Date.now() - review.created > 35000
    )
      throw Error('Review expired or wallet changed.');
    const result = await provider.signAndSendTransaction(review.tx, { skipPreflight: false });
    const signature = typeof result === 'string' ? result : result?.signature;
    if (!signature || !/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(signature))
      throw Error('No receipt. Check wallet activity before retrying.');
    const next = {
      signature,
      status: 'pending',
      intent: review.intent,
      profit_signature: profitRef,
    };
    save(next);
    setPayment('');
    setPause(false);
    edit('');
    reference(undefined);
    sessionStorage.setItem(key, JSON.stringify(next));
  }
  async function watch(enabled: boolean, freeze_cards: boolean) {
    await post('watch', { enabled, freeze_cards });
    reload((x) => x + 1);
  }
  const card = cards.find((c) => c.status === 'active' && !c.frozen && !c.activation_pending);
  const sale = account?.sale;
  const debt = Number(position?.usdc_debt || 0);
  const {
    repay,
    card: cardAmount,
    retained,
  } = allocation(sale?.profit ?? income, sale ? (position?.usdc_debt ?? '0') : exampleDebt);
  const simulatedSupply = Math.max(0, Number(example) || 0);
  const simulatedDebt = Math.max(0, Number(exampleDebt) || 0);
  const stressed = simulatedSupply * (1 - shock / 100);
  const canFund =
    receipt?.status === 'finalized' &&
    receipt.intent.asset === 'USDC' &&
    ['borrow', 'withdraw'].includes(receipt.intent.operation);
  const topup = canFund ? Number(receipt?.topup || 0) : 0;
  const isDebt = receipt?.intent.operation === 'borrow';
  return (
    <div className="lend">
      <div className="row">
        <div>
          <h2>Supply & borrow</h2>
          <p>Kamino · Solana mainnet</p>
        </div>
        <button
          className="btn"
          disabled={busy}
          onClick={() => {
            setReview(undefined);
            reload((x) => x + 1);
          }}
        >
          <RefreshCw size={15} />
          Refresh
        </button>
      </div>
      {loadError && <p role="alert">{loadError}</p>}
      <div className="lendRates">
        {(
          [
            ['USDC', 'Supply APY', 'supply'],
            ['SOL', 'Supply APY', 'supply'],
            ['USDC', 'Borrow APY', 'borrow'],
          ] as const
        ).map(([name, label, type]) => (
          <button
            key={label + name}
            className="panel"
            disabled={locked}
            onClick={() => change(type === 'borrow' ? 'borrow' : 'deposit', name)}
          >
            <span className="row">
              <span>
                {name} · {label}
              </span>
              <ArrowUpRight size={17} />
            </span>
            <strong>{pct(rates?.[name][type])}</strong>
          </button>
        ))}
      </div>
      <p>
        Variable rates {rates ? '· Checked ' + new Date(rates.checked).toLocaleTimeString() : ''}.
        Deposits can lose value. Borrowing can lead to liquidation.
      </p>
      <div className="lendGrid">
        <section className="panel lendOrder">
          <div className="ranges">
            {(Object.keys(operations) as Operation[]).map((k) => (
              <button
                key={k}
                disabled={locked}
                aria-pressed={op === k}
                onClick={() => change(k, asset)}
              >
                {operations[k]}
              </button>
            ))}
          </div>
          <label>
            Amount
            <div className="lendInput">
              <input
                aria-label="Amount"
                disabled={locked || !!review}
                value={amount}
                inputMode="decimal"
                placeholder="0.00"
                onChange={(e) => {
                  edit(e.target.value);
                  reference(undefined);
                }}
              />
              <select
                aria-label="Asset"
                disabled={locked || !!review || op === 'borrow' || op === 'repay'}
                value={asset}
                onChange={(e) => change(op, e.target.value as Asset)}
              >
                <option>USDC</option>
                <option>SOL</option>
              </select>
            </div>
          </label>
          <Line
            name={op === 'repay' || op === 'borrow' ? 'Borrow APY' : 'Supply APY'}
            value={pct(rates?.[asset][op === 'repay' || op === 'borrow' ? 'borrow' : 'supply'])}
          />
          {op === 'deposit' && (
            <Line
              name="Estimated annual interest"
              value={
                valid && rates ? (cash * Number(rates[asset].supply)).toFixed(5) + ' ' + asset : '—'
              }
            />
          )}
          {op === 'withdraw' && (
            <Line
              name="Withdrawable"
              value={holding ? Number(holding.withdrawable).toFixed(6) + ' ' + asset : '—'}
            />
          )}
          {op === 'repay' && <Line name="USDC owed" value={position ? debt.toFixed(6) : '—'} />}
          {op === 'borrow' && (
            <>
              <Line name="Estimated LTV with 1% buffer" value={pct(preview)} />
              <p>
                Supply SOL first. DenPay requires LTV below 30% and below Kamino’s applicable
                limits. Loan proceeds carry interest.
              </p>
            </>
          )}
          {op === 'deposit' && (
            <p>
              Supply adds collateral to your standard position. Interest changes with market demand.
            </p>
          )}
          {op === 'withdraw' && <p>Reducing collateral can raise liquidation risk.</p>}
          {op === 'repay' && (
            <p>Use wallet USDC to reduce debt. Check remaining interest after confirmation.</p>
          )}
          {wallet && op === 'borrow' && blocked && (
            <p role="alert">
              Borrowing requires an eligible SOL position without USDC deposits or a risk alert.
            </p>
          )}
          {wallet && op === 'borrow' && Number(preview) >= 0.3 && (
            <p role="alert">Reduce the requested amount to stay below 30% LTV.</p>
          )}
          {wallet && (
            <p className="lendNotice">
              Real mainnet funds · SOL needed for fees and account setup.{' '}
              {sandbox ? 'Cards are in sandbox.' : ''}
            </p>
          )}
          {review ? (
            <>
              <p>
                Simulation passed. {operations[op]} {amount} {asset} with {wallet?.slice(0, 5)}…
                {wallet?.slice(-4)}.{' '}
                {['borrow', 'withdraw'].includes(op) &&
                  'Estimated LTV after ' + pct(review.estimate) + '.'}{' '}
                Verify all wallet changes before signing.
              </p>
              <div className="row">
                <button className="btn" onClick={() => setReview(undefined)}>
                  Cancel
                </button>
                <button className="btn primary" disabled={locked} onClick={() => run(sign)}>
                  Review in wallet
                </button>
              </div>
            </>
          ) : (
            <button
              className="btn primary w-full"
              disabled={
                locked ||
                (!!wallet && (!account || !rates || !valid || blocked || Number(preview) >= 0.3))
              }
              onClick={() => (wallet ? run(prepare) : connect())}
            >
              {busy
                ? 'Working…'
                : pending
                  ? 'Waiting for finality'
                  : wallet
                    ? 'Simulate ' + operations[op].toLowerCase()
                    : 'Sign in with Solana'}
            </button>
          )}
          {err && <p role="alert">{err}</p>}
          {receipt && (
            <div className="lendReceipt">
              <a
                className="textlink"
                target="_blank"
                rel="noreferrer"
                href={'https://solscan.io/tx/' + receipt.signature}
              >
                {operations[receipt.intent.operation]} · {receipt.status} <ArrowUpRight size={14} />
              </a>
              {receipt.status === 'unverified' && (
                <p role="alert">
                  Transaction found, details unverified. Check Solscan before continuing.
                </p>
              )}
              {pending && pause && (
                <p>
                  Confirmation is taking longer than usual. Check the transaction on Solscan before
                  dismissing.
                </p>
              )}
              {pending && pause && (
                <button
                  className="btn"
                  onClick={() => {
                    save(null);
                    sessionStorage.removeItem(key);
                  }}
                >
                  Dismiss
                </button>
              )}
              {pending && pause && (
                <button className="btn" onClick={() => setPause(false)}>
                  Check again
                </button>
              )}
              {canFund && (
                <>
                  <p>
                    {isDebt
                      ? 'You still owe the borrowed USDC plus interest.'
                      : 'Withdrawal can include your original supply.'}{' '}
                    Card funding requires a separate payment. The quote leaves 10% of the top-up for
                    fees. Check the final amount before paying.
                  </p>
                  {topup < 9 && <p>Below the $9 top-up minimum after the fee allowance.</p>}
                  {payment ? (
                    <a className="textlink" href="#vault">
                      {payment} · View cards
                    </a>
                  ) : !card ? (
                    <a href="#vault" className="textlink">
                      Manage cards
                    </a>
                  ) : (
                    topup >= 9 && (
                      <button
                        disabled={busy}
                        className="btn"
                        onClick={() =>
                          run(async () => {
                            const data = await apiRequest('/api/cards/payment', {
                              method: 'POST',
                              body: JSON.stringify({
                                purpose: 'topup',
                                lending_signature: receipt.signature,
                                card_id: card.vibed_card_id,
                                amount_usd: topup,
                              }),
                            });
                            setPayment('Payment request · ' + data.payment.pay_amount + ' USDC');
                          })
                        }
                      >
                        {sandbox ? 'Test payment' : 'Request top-up'} · {usd(topup)}
                      </button>
                    )
                  )}
                </>
              )}
            </div>
          )}
        </section>
        <section className="panel">
          <h3>Standard position</h3>
          {!wallet ? (
            <p>
              Sign in to see your deposits, debt and liquidation threshold. No signature is needed
              to explore rates or the calculator.
            </p>
          ) : (
            <p>
              {wallet.slice(0, 6)}…{wallet.slice(-5)} · Kamino main market
            </p>
          )}
          <Line name="Supplied" value={usd(position?.supply)} />
          <Line name="Borrowed" value={usd(position?.debt)} />
          <Line name="Loan-to-value" value={pct(position?.ltv)} />
          <Line
            name="Liquidation threshold"
            value={Number(position?.liquidation) > 0 ? pct(position?.liquidation) : '—'}
          />
          <div className="lendTrack">
            <div style={{ width: Math.min(100, Number(position?.ltv || 0) * 100) + '%' }} />
          </div>
          {account?.warning && <p role="alert">High leverage. Review your debt now.</p>}
          {position && !position.supported && (
            <p>Additional assets or risk settings detected. Manage complex positions on Kamino.</p>
          )}
          {account && (
            <>
              <Line name="Estimated USDC interest" value={Number(account.interest).toFixed(2)} />
              <p>
                Measured since the first balance check. Changes to supply shares reset this
                estimate.
              </p>
              {Number(account.interest) > 0 && (
                <button
                  className="btn"
                  disabled={locked}
                  onClick={() => jump('withdraw', account.interest)}
                >
                  Review interest withdrawal
                </button>
              )}
              <h3>
                <ShieldCheck size={18} /> Debt alerts
              </h3>
              <label>
                <input
                  disabled={busy}
                  type="checkbox"
                  checked={!!account.watch}
                  onChange={(e) => run(() => watch(e.target.checked, false))}
                />{' '}
                {account.telegram ? 'Monitor LTV and alert via Telegram' : 'Monitor loan-to-value'}
              </label>
              {!account.telegram && (
                <p>
                  <a className="textlink" href="#vault">
                    Link Telegram under Cards to enable alerts.
                  </a>
                </p>
              )}
              {account.watch && (
                <>
                  <label>
                    <input
                      disabled={busy}
                      type="checkbox"
                      checked={account.watch.freeze_cards}
                      onChange={(e) => run(() => watch(true, e.target.checked))}
                    />{' '}
                    Freeze all active {sandbox ? 'test ' : ''}cards at high LTV
                  </label>
                  <p>
                    {account.watch.last_error
                      ? 'Last monitoring check failed.'
                      : account.watch.last_checked
                        ? 'Checked ' + new Date(account.watch.last_checked).toLocaleString()
                        : 'Waiting for first check.'}{' '}
                    Alerts start at 30% LTV or 80% of the liquidation threshold, whichever comes
                    first. Freezing cards cannot stop liquidation.
                  </p>
                </>
              )}
            </>
          )}
          <a
            className="textlink"
            href="https://docs.kamino.com/products/borrow/borrowing"
            target="_blank"
            rel="noreferrer"
          >
            Kamino borrowing guide <ArrowUpRight size={15} />
          </a>
        </section>
      </div>
      <div className="lendGrid">
        <section className="panel">
          <h3>Collateral stress test</h3>
          <p>Illustration with SOL collateral and fixed USDC debt. Excludes fees and interest.</p>
          <div className="row">
            {[
              ['SOL value (USD)', example, setExample],
              ['Debt (USDC)', exampleDebt, changeDebt],
            ].map(([label, n, set]) => (
              <label key={String(label)}>
                {String(label)}
                <input
                  type="number"
                  value={String(n)}
                  min="0"
                  onChange={(e) => (set as typeof edit)(e.target.value)}
                />
              </label>
            ))}
          </div>
          <label className="range">
            SOL price drop · {shock}%
            <input
              type="range"
              min={0}
              max={90}
              value={shock}
              onChange={(e) => drop(Number(e.target.value))}
            />
          </label>
          <Line name="Stressed LTV" value={stressed ? pct(simulatedDebt / stressed) : '—'} />
          <Line
            name="DenPay borrowing rule"
            value={stressed && simulatedDebt / stressed < 0.3 ? 'Below 30%' : 'Blocked'}
          />
        </section>
        <section className="panel">
          <h3>Profit allocation</h3>
          {sale ? (
            <Line name="Latest unreserved sale profit" value={usd(sale.profit)} />
          ) : (
            <label>
              Example profit (USDC)
              <input
                type="number"
                min="0"
                value={income}
                onChange={(e) => changeIncome(e.target.value)}
              />
            </label>
          )}
          <Line name="Repay up to 60%" value={usd(repay)} />
          <Line name="Keep invested" value={usd(retained)} />
          <Line name="Card allocation · 15%" value={usd(cardAmount)} />
          <p>
            {sale
              ? 'Suggested split for one recorded sale. Each action needs confirmation.'
              : 'Simulation only. Any unused repayment allocation stays invested.'}
          </p>
          {sale?.repaid && <p>Repayment recorded for this sale.</p>}
          {sale && !sale.repaid && repay > 0 && (
            <button
              className="btn"
              disabled={locked}
              onClick={() => jump('repay', repay.toFixed(2))}
            >
              Review repayment
            </button>
          )}
          {sale && cardAmount >= 9 && (
            <button
              className="btn"
              disabled={locked}
              onClick={() =>
                run(async () => {
                  await apiRequest('/api/vault/harvest', {
                    method: 'POST',
                    body: JSON.stringify({ signature: sale.signature, split_to_card_pct: '0.15' }),
                  });
                  reload((x) => x + 1);
                  location.hash = 'vault';
                })
              }
            >
              {sandbox ? 'Request test payment' : 'Request card payment'}
            </button>
          )}
        </section>
      </div>
    </div>
  );
}
