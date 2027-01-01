import { useEffect, useState } from 'react';
import { ArrowRight, ArrowLeft, Check, RotateCcw, ArrowUpRight, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { Brand } from './Navbar';
import { ToolLinks } from './StrategyNav';
import { VirtualCard } from './VirtualCard';

const money = (n: unknown) =>
  Number(n).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
function ProofHeader() {
  return (
    <header className="proofHeader">
      <a href="/">
        <Brand />
      </a>
      <nav>
        <a href="/demo">Demo</a>
        <a href="/benchmarks">Benchmarks</a>
        <a href="/app" className="textlink">
          Open app <ArrowUpRight size={15} />
        </a>
      </nav>
    </header>
  );
}
function Line({ name, value }: { name: string; value: string }) {
  return (
    <div className="row receiptLine">
      <span>{name}</span>
      <b>{value}</b>
    </div>
  );
}
const steps = [
  'Transfer',
  'Reserve',
  'Kamino',
  'Borrow',
  'Profit',
  'Purchase',
  'DCA',
  'Risk',
  'Summary',
];
const initial = {
  floor: 1000,
  buffer: 5,
  split: 35,
  shock: 25,
  loan: 100,
  use_credit: false,
  days: 90,
  purchase_cents: 1840,
  allocation: 2,
  roundup: true,
};
type Market = { SOL: { supply: string }; USDC: { borrow: string }; checked: string };
const percent = (value: unknown) => (Number(value) * 100).toFixed(2) + '%';
const total = (label: string, value: string) => (
  <div className="receiptTotal">
    <small>{label}</small>
    <strong>{value}</strong>
  </div>
);
export function Demo({ tool }: { tool?: number } = {}) {
  const advanced = tool !== undefined;
  const [demoStep, setStep] = useState(() =>
    Math.max(
      0,
      steps.findIndex(
        (label) => label.toLowerCase() === new URLSearchParams(location.search).get('step'),
      ),
    ),
  );
  const step = tool ?? demoStep;
  function go(next: number) {
    setStep(next);
    requestAnimationFrame(() => {
      if (window.scrollY > 100 || window.innerWidth <= 760)
        document.querySelector('.stepNav')?.scrollIntoView({ block: 'start' });
    });
  }
  const [params, change] = useState(() => {
    const raw = new URLSearchParams(location.search).get('split');
    const split = raw === null || raw.trim() === '' ? initial.split : Number(raw);
    return Number.isInteger(split) && split >= 0 && split <= 40 && split % 5 === 0
      ? { ...initial, split }
      : initial;
  });
  const [rates, setRates] = useState<Market>();
  const [rateError, setRateError] = useState(false);
  const [rateTry, retryRates] = useState(0);
  useEffect(() => {
    let active = true;
    setRateError(false);
    setRates(undefined);
    apiRequest<Market>('/api/lending/market')
      .then((data) => {
        if (active) setRates(data);
      })
      .catch(() => {
        if (active) setRateError(true);
      });
    return () => {
      active = false;
    };
  }, [rateTry]);
  const project = (balance: number, apy: string) =>
    balance * ((1 + Number(apy)) ** (params.days / 365) - 1);
  const [quoteAmount, setQuoteAmount] = useState('50');
  const [chain, choose] = useState(8453);
  const [routes, setRoutes] = useState<any[] | null>(null);
  const [result, setResult] = useState<any>();
  const [error, setError] = useState(false);
  const [retry, reload] = useState(0);
  useEffect(() => {
    let active = true;
    setRoutes(null);
    if (advanced && step !== 0) return;
    if (!/^\d+(\.\d{1,2})?$/.test(quoteAmount) || +quoteAmount < 5 || +quoteAmount > 100000) {
      setRoutes([]);
      return;
    }
    const wait = setTimeout(
      () =>
        apiRequest('/api/bridge/quote', {
          method: 'POST',
          body: JSON.stringify({ amount_usd: Number(quoteAmount), source_chain_id: chain }),
        })
          .then((r) => {
            if (active) setRoutes(r.routes.filter((q: any) => q.is_live_quote));
          })
          .catch(() => {
            if (active) setRoutes([]);
          }),
      250,
    );
    return () => {
      active = false;
      clearTimeout(wait);
    };
  }, [chain, retry, quoteAmount, advanced && step === 0]);
  const query = new URLSearchParams(
    Object.entries(params)
      .filter(([k]) => k !== 'days')
      .map(([k, v]) => [k, String(v)]),
  ).toString();
  useEffect(() => {
    let active = true;
    setError(false);
    const timer = setTimeout(
      () =>
        apiRequest('/api/demo?' + query)
          .then((v) => {
            if (active) {
              if (!v.debt) throw Error();
              setResult(v);
            }
          })
          .catch(() => {
            if (active) setError(true);
          }),
      90,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, retry]);
  function update(patch: Partial<typeof initial>) {
    if (patch.days === undefined) setResult(null);
    change((prev) => ({ ...prev, ...patch }));
  }
  const purchase = money(params.purchase_cents / 100);
  const reset = () => {
    setQuoteAmount('50');
    change(initial);
    setResult(null);
    retryRates((n) => n + 1);
    choose(8453);
    reload(retry + 1);
  };
  const range = (
    key: Exclude<keyof typeof initial, 'use_credit' | 'roundup'>,
    label: string,
    min: number,
    max: number,
    step: number,
  ) => (
    <label className="range">
      <span className="row">
        {label}
        <b>
          {key === 'purchase_cents'
            ? purchase
            : key === 'floor' || key === 'loan'
              ? money(params[key])
              : key === 'days'
                ? params.days + ' days'
                : params[key] + '%'}
        </b>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={params[key]}
        aria-label={label}
        onChange={(e) => update({ [key]: Number(e.target.value) })}
      />
    </label>
  );
  const r = result;
  const d = r?.debt;
  const title = [
    'Compare transfer routes',
    'Set your reserve',
    'Supply SOL on Kamino',
    'Borrow against SOL',
    'Split the trading profit',
    'Buy a coffee',
    'Save toward a SOL purchase',
    'Stress-test the loan',
    'Review the numbers',
  ][step];
  return (
    <div className={advanced ? 'proof strategy' : 'proof'}>
      {!advanced && <ProofHeader />}
      <main>
        {advanced ? (
          <>
            <div className="strategyHeading">
              <div>
                <h1>Strategy simulator</h1>
                <p>
                  Example portfolio · Changes stay here and never affect your wallet or test card.
                </p>
              </div>
              <button onClick={reset}>
                <RotateCcw size={15} /> Reset
              </button>
            </div>
            <div className="strategyStats">
              {total('Starting equity', '$1,220.00')}
              {total('Spending limit', r ? money(r.shield.safe_spend_ceiling_usd) : '—')}
              {total('Card after purchase', r ? money(r.remaining) : '—')}
              {total('Debt after repayment', d ? money(d.outstanding) : '—')}
            </div>
            <ToolLinks selected={step} />
          </>
        ) : (
          <>
            <div className="proofIntro">
              <small>Interactive demo · About one minute</small>
              <h1>How much profit goes on your card?</h1>
              <p>
                Split a $100 profit between a virtual card, loan repayment and your wallet. Try a
                coffee purchase and see how a market drop affects spending. Simulated transactions ·
                No wallet needed.
              </p>
            </div>
            <div className="stepNav">
              {steps.map((s, i) => (
                <button
                  key={s}
                  onClick={() => go(i)}
                  aria-current={step === i ? 'step' : undefined}
                >
                  <span>{i + 1}</span>
                  {s}
                </button>
              ))}
            </div>
          </>
        )}
        <section className="panel demoGrid">
          <div>
            <h2>{advanced && step === 5 ? 'Test a card payment' : title}</h2>
            {step === 0 && (
              <>
                <p>Compare routes to Solana USDC. Quotes are read-only and do not move funds.</p>
                {advanced && (
                  <label className="qinput">
                    <input
                      aria-label="Transfer amount"
                      inputMode="decimal"
                      value={quoteAmount}
                      onChange={(e) => setQuoteAmount(e.target.value)}
                    />
                    USDC
                  </label>
                )}
                <div className="ranges">
                  {[
                    [8453, 'Base'],
                    [42161, 'Arbitrum'],
                    [1, 'Ethereum'],
                    ...(advanced
                      ? [
                          [10, 'Optimism'],
                          [137, 'Polygon'],
                          [56, 'BNB Chain'],
                        ]
                      : []),
                  ].map(([id, name]) => (
                    <button key={id} onClick={() => choose(Number(id))} aria-pressed={chain === id}>
                      {name}
                    </button>
                  ))}
                </div>
                {advanced &&
                (!/^\d+(\.\d{1,2})?$/.test(quoteAmount) ||
                  +quoteAmount < 5 ||
                  +quoteAmount > 100000) ? (
                  <p>Enter 5 to 100,000 USDC.</p>
                ) : !routes ? (
                  <p>Fetching quotes…</p>
                ) : !routes.length ? (
                  <button className="btn" onClick={() => reload(retry + 1)}>
                    No live quotes · Retry
                  </button>
                ) : (
                  routes.map((q) => (
                    <Line
                      key={q.provider}
                      name={q.provider + ' · ~' + q.eta_seconds + ' s'}
                      value={Number(q.expected_usdc_out).toFixed(2) + ' USDC'}
                    />
                  ))
                )}
              </>
            )}
            {step === 1 && (
              <>
                <p>
                  Set aside your principal and a buffer. Only the excess can count toward a card
                  payment.
                </p>
                {range('floor', 'Principal target', 500, 1500, 50)}
                {range('buffer', 'Safety buffer', 0, 30, 1)}
              </>
            )}
            {step === 2 && (
              <>
                <p>
                  Supply $900 of the portfolio as SOL collateral on Kamino. The other $320 stays in
                  USDC. Supplying SOL keeps you exposed to price changes.
                </p>
                {range('days', 'Projection period', 30, 360, 30)}
                <Line name="SOL supply APY" value={rates ? percent(rates.SOL.supply) : '—'} />
                <Line name="USDC borrow APY" value={rates ? percent(rates.USDC.borrow) : '—'} />
                {rates ? (
                  <p>
                    Kamino main market · Rates checked{' '}
                    {new Date(rates.checked).toLocaleTimeString()}. Rates vary.
                  </p>
                ) : (
                  <button className="btn" onClick={() => retryRates((x) => x + 1)}>
                    {rateError ? 'Rates unavailable · Retry' : 'Checking rates…'}
                  </button>
                )}
              </>
            )}
            {step === 3 && (
              <>
                <p>
                  Borrow USDC against the supplied SOL. DenPay checks a 30% loan-to-value limit with
                  a 1% buffer on new debt.
                </p>
                {range('loan', 'Loan request', 0, 300, 25)}
                <label className="demoToggle">
                  <input
                    type="checkbox"
                    checked={params.use_credit}
                    onChange={(e) => update({ use_credit: e.target.checked })}
                  />
                  Use $20 of the loan for the card
                </label>
                <p>
                  {d?.blocked
                    ? 'Request blocked. Try $250 or less.'
                    : params.use_credit && d && Number(d.credit_card) === 0
                      ? 'Credit top-up skipped. Check your loan amount and reserve.'
                      : 'Borrowed USDC incurs interest, including the amount left in your wallet.'}
                </p>
              </>
            )}
            {step === 4 && (
              <>
                <p>
                  The portfolio includes a $300 sale that cost $200. Use up to $60 of that profit to
                  repay debt and choose how much goes to the card.
                </p>
                {range('split', 'Card share of eligible profit', 0, 40, 5)}
                {d && (
                  <>
                    <Line name="Realized profit" value={money(r.profit)} />
                    <Line name="Eligible for allocation" value={money(d.eligible)} />
                    <Line name="Kept in wallet from profit" value={money(d.retained)} />
                  </>
                )}
                <p>This simulation excludes fees and projected interest.</p>
              </>
            )}
            {advanced && step === 5 && range('purchase_cents', 'Purchase amount', 10, 10000, 10)}
            {step === 5 && r && (
              <>
                {!advanced && <p>Try a purchase with the simulated virtual card.</p>}
                <Line name="From profit" value={money(d.profit_card)} />
                <Line name="From borrowed USDC" value={money(d.credit_card)} />
                <Line name="Card before purchase" value={money(r.loaded)} />
                <Line
                  name={'Purchase · ' + purchase}
                  value={Number(r.charged) > 0 ? 'Approved' : 'Declined'}
                />
                {Number(r.charged) === 0 && (
                  <p>
                    Insufficient balance. Increase the allocation or lower the reserve. Profit
                    top-ups start at $9.
                  </p>
                )}
              </>
            )}
            {advanced && step === 6 && (
              <>
                {range('purchase_cents', 'Purchase amount', 10, 10000, 10)}
                {range('allocation', 'Extra allocation', 0, 10, 1)}
                <label className="demoToggle">
                  <input
                    type="checkbox"
                    checked={params.roundup}
                    onChange={(e) => update({ roundup: e.target.checked })}
                  />
                  Round up to the next dollar
                </label>
              </>
            )}
            {step === 6 && r && (
              <>
                <p>
                  {Number(r.charged) > 0
                    ? advanced
                      ? 'Set aside a portion of your purchase for a future SOL buy.'
                      : 'Round $18.40 up to $19 and add 2% of the purchase to a future SOL buy.'
                    : 'The purchase was declined. Nothing enters the queue.'}
                </p>
                <Line name="Round-up" value={money(r.dca.roundup_usd)} />
                <Line name={params.allocation + '% allocation'} value={money(r.dca.cashback_usd)} />
                <Line name="Queued for SOL" value={money(r.dca.total_added_usd)} />
                <p>
                  {money(Math.max(0, 1 - r.dca.total_added_usd))} to the $1 minimum. Buying requires
                  separate wallet funds and approval.
                </p>
              </>
            )}
            {step === 7 && (
              <>
                <p>
                  A 12% hourly drop or 15% portfolio drawdown triggers the card freeze. A frozen
                  card cannot stop liquidation.
                </p>
                {range('shock', 'SOL decline in one hour', 0, 80, 1)}
                {d && (
                  <>
                    <Line name="Collateral after drop" value={money(d.stressed_collateral)} />
                    <Line name="LTV after repayment" value={percent(d.ltv)} />
                    <Line name="Stressed LTV" value={percent(d.stressed_ltv)} />
                    <p className={d.warning ? 'demoAlert' : ''}>
                      {d.warning
                        ? 'High LTV. DenPay would pause new borrowing.'
                        : Number(d.outstanding)
                          ? 'Below the 30% alert level.'
                          : 'No outstanding debt.'}{' '}
                      Kamino sets the actual liquidation threshold.
                    </p>
                  </>
                )}
              </>
            )}
            {step === 8 && r && (
              <>
                <p>Simulated results. No funds moved.</p>
                <Line name="SOL supplied · opening value" value={money(d.collateral)} />
                <Line name="USDC borrowed" value={money(d.borrowed)} />
                <Line name="Repaid from profit" value={money(d.repaid)} />
                <Line name="Remaining debt" value={money(d.outstanding)} />
                <Line name="Stressed LTV" value={percent(d.stressed_ltv)} />
                <Line name="Pending SOL buy" value={money(r.dca.total_added_usd)} />
                <div className="demoLinks">
                  <a className="textlink" href="/smart-account">
                    Devnet refill <ArrowUpRight size={15} />
                  </a>
                  <a className="textlink" href="/lending">
                    Explore Kamino <ArrowUpRight size={15} />
                  </a>
                  <a className="textlink" href="/benchmarks">
                    Test results <ArrowUpRight size={15} />
                  </a>
                </div>
              </>
            )}
            {error && (
              <button className="btn" onClick={() => reload(retry + 1)}>
                Calculation unavailable · Retry
              </button>
            )}
          </div>
          <div className="demoReceipt" aria-live="polite">
            {advanced && step === 0 ? (
              <>
                {total(
                  'Best quoted output',
                  routes?.length
                    ? Math.max(...routes.map((r) => Number(r.expected_usdc_out))).toFixed(2) +
                        ' USDC'
                    : '—',
                )}
                <Line name="Destination" value="Solana" />
                <Line name="Routes available" value={String(routes?.length ?? 0)} />
                <p>
                  These are reference prices. The Devnet pilot accepts Circle test USDC on Solana.
                </p>
                <a className="textlink" href="#deposit">
                  Open Devnet deposit ↗
                </a>
              </>
            ) : !r ? (
              <small>{error ? 'Calculation unavailable' : 'Calculating…'}</small>
            ) : step <= 1 ? (
              <>
                {total('Example portfolio', '$1,220.00')}
                <Line name="Principal + buffer" value={money(r.shield.protected_threshold_usd)} />
                <Line
                  name="Above target before top-up"
                  value={money(r.shield.harvestable_alpha_usd)}
                />
                {step === 1 && (
                  <>
                    <Line
                      name="Buffer"
                      value={money(r.shield.protected_threshold_usd - params.floor)}
                    />
                    <Line
                      name={'Allocation at ' + params.split + '%'}
                      value={money(r.shield.recommended_card_harvest_usd)}
                    />
                    <Line
                      name="Market adjustment"
                      value={money(
                        r.shield.safe_spend_ceiling_usd - r.shield.recommended_card_harvest_usd,
                      )}
                    />
                    <Line
                      name="Estimated spending limit"
                      value={money(r.shield.safe_spend_ceiling_usd)}
                    />
                    <p>The sale and loan steps determine the actual simulated card balance.</p>
                  </>
                )}
              </>
            ) : step === 2 ? (
              <>
                {total('SOL supplied', money(d.collateral))}
                <div className="demoBar">
                  <span style={{ width: '73.77%' }} />
                </div>
                <Line name="USDC in wallet" value="$320.00" />
                <Line name="Total equity" value="$1,220.00" />
                <Line
                  name={params.days + '-day supply interest'}
                  value={rates ? money(project(d.collateral, rates.SOL.supply)) : '—'}
                />
                <p>
                  Assumes a constant SOL price and APY. Projected interest is excluded from the card
                  balance.
                </p>
              </>
            ) : step === 3 ? (
              <>
                {total('Simulated loan', money(d.borrowed))}
                <Line name="Loan-to-value" value={percent(d.initial_ltv)} />
                <Line
                  name={params.days + '-day borrowing cost'}
                  value={rates ? money(project(d.borrowed, rates.USDC.borrow)) : '—'}
                />
                <Line name="Loan sent to card" value={money(d.credit_card)} />
                <Line name="Loan left in wallet" value={money(d.borrowed - d.credit_card)} />
                <p>Drawing a loan increases cash and debt equally. It creates no profit.</p>
              </>
            ) : step === 4 ? (
              <>
                {advanced && (
                  <div className="profitSplit">
                    {total('Profit to card', money(d.profit_card))}
                    <div className="profitTrack" aria-hidden="true">
                      {[d.profit_card, d.repaid, d.retained].map((n, i) => (
                        <i key={i} style={{ width: Number(n) + '%' }} />
                      ))}
                    </div>
                    <div className="profitLabels">
                      <span>Card</span>
                      <span>Repayment</span>
                      <span>Wallet</span>
                    </div>
                  </div>
                )}
                {!advanced && total('Debt after repayment', money(d.outstanding))}
                <Line name="Loan principal" value={money(d.borrowed)} />
                <Line name="Repaid from profit" value={money(d.repaid)} />
                <Line name="Profit sent to card" value={money(d.profit_card)} />
                <Line name="Borrowed funds on card" value={money(d.credit_card)} />
                <Line name="Total card balance" value={money(r.loaded)} />
                {Number(d.profit_card) === 0 && <p>Profit allocation is below the $9 minimum.</p>}
              </>
            ) : (
              <>
                <VirtualCard card={{ frozen: step >= 7 && r.risk.should_freeze_cards }} />
                <Line name="Simulated card balance" value={money(r.remaining)} />
                {step <= 6 ? (
                  <>
                    <Line name="Purchase charged" value={money(r.charged)} />
                    <Line name="Outstanding debt" value={money(d.outstanding)} />
                  </>
                ) : (
                  <>
                    {step === 8 && (
                      <>
                        <Line name="Profit + credit loaded" value={money(r.loaded)} />
                        <Line name="Purchase charged" value={money(r.charged)} />
                      </>
                    )}
                    <Line
                      name="Card status"
                      value={r.risk.should_freeze_cards ? 'Frozen' : 'Active'}
                    />
                    <Line name="Next $5 charge" value={r.decision} />
                  </>
                )}
              </>
            )}
          </div>
        </section>
        {!advanced && (
          <div className="row demoFoot">
            <button className="btn" disabled={!step} onClick={() => go(step - 1)}>
              <ArrowLeft size={16} />
              Back
            </button>
            {step < steps.length - 1 ? (
              <button className="btn primary" disabled={!r || error} onClick={() => go(step + 1)}>
                {
                  [
                    'Set reserve',
                    'Supply SOL',
                    'Explore borrowing',
                    'Review profit',
                    'Try $18.40 purchase',
                    'See round-up',
                    'Test market drop',
                    'View summary',
                  ][step]
                }
                <ArrowRight size={16} />
              </button>
            ) : (
              <button
                className="btn"
                onClick={() => {
                  go(0);
                  reset();
                }}
              >
                <RotateCcw size={16} />
                Start over
              </button>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

export function Benchmarks() {
  const [report, setReport] = useState<any>();
  useEffect(() => {
    fetch('/benchmark-results.json', { cache: 'no-store' })
      .then((r) => r.json())
      .then(setReport)
      .catch(() => setReport(null));
  }, []);
  const r = report;
  return (
    <div className="proof">
      <ProofHeader />
      <main>
        <div className="proofIntro">
          <small>Engineering · DenPay</small>
          <h1>Test results</h1>
          <p>{r ? 'Measured ' + new Date(r.measured).toUTCString() : 'No results loaded.'}</p>
        </div>
        {r && (
          <>
            <div className="proofStats">
              {[
                [
                  r.scenarios.principal,
                  'Reserve calculations',
                  r.scenarios.blocked.toLocaleString('en-US') + ' at or below target',
                ],
                [r.scenarios.risk, 'Market scenarios', r.scenarios.frozen + ' freeze decisions'],
                [r.replays, 'Duplicate webhook deliveries', 'One debit · one allocation'],
              ].map(([value, label, detail]) => (
                <section className="panel" key={label}>
                  <small>{label}</small>
                  <strong>{value.toLocaleString('en-US')}</strong>
                  <small>{detail}</small>
                </section>
              ))}
            </div>
            <div className="benchGrid">
              <section className="panel">
                <h2>
                  <ShieldCheck size={19} />
                  Settlement checks
                </h2>
                <p>
                  Local PostgreSQL, signed test events and simulated Solana and card provider
                  responses.
                </p>
                {r.checks.map((s: string) => (
                  <div key={s} className="checkRow">
                    <Check size={15} />
                    {s}
                  </div>
                ))}
              </section>
              <section className="panel">
                <h2>Bridge quotes</h2>
                <p>
                  One request per provider for 50 USDC from Base to Solana. Timing includes failed
                  requests. No transfer was sent.
                </p>
                {r.providers.map((q: any) => (
                  <Line
                    key={q.provider}
                    name={q.provider + ' · ' + q.ms + ' ms'}
                    value={q.output ? Number(q.output).toFixed(2) + ' USDC' : 'Unavailable'}
                  />
                ))}
                <h2 className="mt-7">Reproduce this run</h2>
                <p>
                  Run from the repository root with Rust, PostgreSQL 17, pg_virtualenv and Python
                  requests.
                </p>
                <code>./scripts/benchmarks.sh</code>
                <a className="textlink mt-4" href="/benchmark-results.json">
                  Raw results <ArrowUpRight size={15} />
                </a>
              </section>
            </div>
            <p>
              These are automated scenarios and a point-in-time quote sample. They do not measure
              production adoption or guarantee future performance.
            </p>
          </>
        )}
      </main>
    </div>
  );
}
