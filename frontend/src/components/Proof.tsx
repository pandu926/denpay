import { useEffect, useState } from 'react';
import { ArrowRight, ArrowLeft, Check, RotateCcw, ArrowUpRight, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { Brand } from './Navbar';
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
        <a href="/" className="textlink">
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
const steps = ['Transfer', 'Reserve', 'Profit', 'Purchase', 'Market drop', 'Summary'];
const initial = { floor: 1000, buffer: 5, split: 35, shock: 25 };
export function Demo() {
  const [step, setStep] = useState(0);
  function go(next: number) {
    setStep(next);
    requestAnimationFrame(() => {
      if (window.scrollY > 100)
        document.querySelector('.stepNav')?.scrollIntoView({ block: 'start' });
    });
  }
  const [params, change] = useState(initial);
  const [chain, choose] = useState(8453);
  const [routes, setRoutes] = useState<any[] | null>(null);
  const [result, setResult] = useState<any>();
  const [error, setError] = useState(false);
  const [retry, reload] = useState(0);
  useEffect(() => {
    let active = true;
    setRoutes(null);
    apiRequest('/api/bridge/quote', {
      method: 'POST',
      body: JSON.stringify({ amount_usd: 50, source_chain_id: chain }),
    })
      .then((r) => {
        if (active) setRoutes(r.routes.filter((q: any) => q.is_live_quote));
      })
      .catch(() => {
        if (active) setRoutes([]);
      });
    return () => {
      active = false;
    };
  }, [chain, retry]);
  useEffect(() => {
    let active = true;
    setError(false);
    const query = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
    const timer = setTimeout(
      () =>
        apiRequest('/api/demo?' + query)
          .then((v) => {
            if (active) setResult(v);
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
  }, [params, retry]);
  const range = (
    key: keyof typeof initial,
    label: string,
    min: number,
    max: number,
    step: number,
  ) => (
    <label className="range">
      <span className="row">
        {label}
        <b>{key === 'floor' ? money(params[key]) : params[key] + '%'}</b>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={params[key]}
        onChange={(e) => {
          setResult(null);
          change({ ...params, [key]: Number(e.target.value) });
        }}
      />
    </label>
  );
  const r = result;
  const title = [
    'Compare transfer routes',
    'Set your reserve',
    'Use a share of profit',
    'Make a purchase',
    'Test the freeze rule',
    'Review the numbers',
  ][step];
  return (
    <div className="proof">
      <ProofHeader />
      <main>
        <div className="proofIntro">
          <small>Interactive demo · About one minute</small>
          <h1>Spend your profits. Keep your principal.</h1>
          <p>
            Quotes come from bridge providers. All balances, trades and card actions here are
            simulated. No wallet or payment required.
          </p>
        </div>
        <div className="stepNav">
          {steps.map((s, i) => (
            <button key={s} onClick={() => go(i)} aria-current={step === i ? 'step' : undefined}>
              <span>{i + 1}</span>
              {s}
            </button>
          ))}
        </div>
        <section className="panel demoGrid">
          <div>
            <h2>{title}</h2>
            {step === 0 && (
              <>
                <p>
                  Get a quote for 50 USDC to Solana. The next step uses a separate example
                  portfolio.
                </p>
                <div className="ranges">
                  {[
                    [8453, 'Base'],
                    [42161, 'Arbitrum'],
                    [1, 'Ethereum'],
                  ].map(([id, name]) => (
                    <button key={id} onClick={() => choose(Number(id))} aria-pressed={chain === id}>
                      {name}
                    </button>
                  ))}
                </div>
                {!routes ? (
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
                  A sale for $300 with a $200 purchase cost leaves $100 in profit. The example
                  excludes fees.
                </p>
                {range('split', 'Share for the card', 0, 50, 5)}
                {r && (
                  <>
                    <Line
                      name="Eligible profit"
                      value={money(Math.min(r.profit, r.shield.harvestable_alpha_usd))}
                    />
                    <Line name="Test top-up" value={money(r.loaded)} />
                    {Number(r.loaded) === 0 && (
                      <p>No top-up. The allocation is below the $9 example minimum.</p>
                    )}
                  </>
                )}
              </>
            )}
            {step === 3 && r && (
              <>
                <p>
                  {Number(r.charged) > 0
                    ? 'An $18.40 purchase queues the round-up and 2% for a future buy. You fund the buy separately.'
                    : 'The test charge was declined. The card needs $18.40.'}
                </p>
                <Line name="Round-up" value={money(r.dca.roundup_usd)} />
                <Line name="2% allocation" value={money(r.dca.cashback_usd)} />
                <Line name="Pending buy" value={money(r.dca.total_added_usd)} />
                <p>{money(Math.max(0, 1 - r.dca.total_added_usd))} to the $1 minimum.</p>
              </>
            )}
            {step === 4 && (
              <>
                <p>
                  A 12% hourly drop or 15% drawdown triggers the freeze rule. Try a smaller drop to
                  compare.
                </p>
                {range('shock', 'One-hour decline', 0, 50, 1)}
                {r && (
                  <>
                    <Line
                      name="Risk engine"
                      value={r.risk.should_freeze_cards ? 'Freeze requested' : 'No freeze'}
                    />
                    <Line name="Next $5 charge" value={r.decision} />
                  </>
                )}
              </>
            )}
            {step === 5 && r && (
              <>
                <p>Results from the DenPay calculation engine. No funds moved.</p>
                <Line name="Profit allocated" value={money(r.loaded)} />
                <Line name="Card purchase" value={money(r.charged)} />
                <Line name="Pending buy" value={money(r.dca.total_added_usd)} />
                <Line name="Test decision" value={r.decision} />
                <a className="textlink mt-4" href="/benchmarks">
                  See test results <ArrowUpRight size={15} />
                </a>
              </>
            )}
            {error && (
              <button className="btn" onClick={() => reload(retry + 1)}>
                Calculation unavailable · Retry
              </button>
            )}
          </div>
          <div className="demoReceipt" aria-live="polite">
            {step >= 2 ? (
              <VirtualCard card={{ frozen: step >= 4 && r?.risk.should_freeze_cards }} />
            ) : (
              <div className="receiptTotal">
                <small>Example portfolio</small>
                <strong>$1,220.00</strong>
              </div>
            )}
            {r ? (
              <>
                {step >= 2 && (
                  <Line
                    name="Simulated card balance"
                    value={money(step === 2 ? r.loaded : r.remaining)}
                  />
                )}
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
                    <p>
                      A planning estimate. The next step checks how much profit the sale actually
                      earned.
                    </p>
                  </>
                )}
                {step >= 2 && (
                  <Line
                    name="Portfolio after top-up, before shock"
                    value={money(1220 - r.loaded)}
                  />
                )}
              </>
            ) : (
              <small>Calculation pending</small>
            )}
          </div>
        </section>
        <div className="row demoFoot">
          <button className="btn" disabled={!step} onClick={() => go(step - 1)}>
            <ArrowLeft size={16} />
            Back
          </button>
          {step < 5 ? (
            <button className="btn primary" disabled={!r || error} onClick={() => go(step + 1)}>
              {
                [
                  'Set reserve',
                  'Review sale',
                  'Try $18.40 purchase',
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
                change(initial);
                choose(8453);
                reload(retry + 1);
              }}
            >
              <RotateCcw size={16} />
              Start over
            </button>
          )}
        </div>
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
