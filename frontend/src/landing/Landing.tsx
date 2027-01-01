import { useState } from 'react';
import {
  Coffee,
  RotateCcw,
  ArrowRight,
  ArrowUpRight,
  ArrowDown,
  Menu,
  X,
  Plus,
  Minus,
  ArrowLeftRight,
  Wallet,
  ChartCandlestick,
  Landmark,
  CreditCard,
  ShieldCheck,
} from 'lucide-react';
import { Brand } from '../components/Navbar';
import { proof } from '../lib/earnProof';
import CardStage from './CardStage';
import { Ribbon } from './Ribbon';
import './landing.css';

document.fonts.add(
  new FontFace('Manrope', 'url(/fonts/manrope.woff2)', { weight: '200 800', display: 'swap' }),
);
const sections = [
  ['How it works', '#how'],
  ['Features', '#features'],
  ['Onchain proof', '#proof'],
  ['Demo', '/demo'],
];
const capabilities = [
  {
    name: 'Transfer',
    Icon: ArrowLeftRight,
    line: 'Bring USDC to Solana',
    text: 'Compare transfer quotes from Relay, LI.FI and deBridge before moving funds across chains.',
    url: '/demo?step=transfer',
    cta: 'Compare routes',
  },
  {
    name: 'Earn',
    Icon: Wallet,
    line: 'Put idle USDC to work',
    text: 'Supply USDC to a Kamino lending pool. Rates vary, and withdrawals depend on available liquidity. Try it with test USDC on Devnet.',
    url: '/smart-account',
    cta: 'Explore Devnet',
  },
  {
    name: 'Trade',
    Icon: ChartCandlestick,
    line: 'Decide where profits go',
    text: 'Set a reserve before allocating realized gains. The demo shows how a profitable trade can pay down debt and fund your card.',
    url: '/demo?step=profit',
    cta: 'Split a profit',
  },
  {
    name: 'Borrow',
    Icon: Landmark,
    line: 'Borrow against SOL',
    text: 'Try borrowing USDC against your SOL in the demo. Check the effect of interest, repayments and a falling SOL price on your loan.',
    url: '/demo?step=borrow',
    cta: 'Try a loan',
  },
  {
    name: 'Spend',
    Icon: CreditCard,
    line: 'Turn spare change into savings',
    text: 'Try a virtual card purchase. DenPay rounds it up and queues the change toward a SOL buy. A purchase of SOL requires funds and approval.',
    url: '/demo?step=dca',
    cta: 'See the round-up',
  },
  {
    name: 'Protect',
    Icon: ShieldCheck,
    line: 'Pause spending in a downturn',
    text: 'Test the card freeze and see how a price drop affects your borrowing risk. Freezing the card cannot prevent liquidation.',
    url: '/demo?step=risk',
    cta: 'Run a stress test',
  },
];
function Integrations() {
  return (
    <section className="integrations" aria-label="Technology and integrations">
      <span>Built with</span>
      <b>
        <svg width="26" viewBox="0 0 34 28" fill="currentColor" aria-hidden="true">
          <path d="M7 0H33L28 6H2Z M2 10H28L33 16H7Z M7 20H33L28 26H2Z" />
        </svg>
        SOLANA
      </b>
      <b>Kamino</b>
      <b>Vibed</b>
      <b>Relay</b>
      <b>LI.FI</b>
      <b>deBridge</b>
    </section>
  );
}
function Split() {
  const [share, setShare] = useState(35);
  const [purchased, tryPurchase] = useState(false);
  const card = share >= 9 ? share : 0;
  const kept = 40 - card;
  return (
    <section id="how" className="landSplit landSection">
      <div>
        <small>How it works</small>
        <h2>
          Why sell your SOL
          <br />
          to buy a coffee?
        </h2>
        <p>
          Set aside the assets you want to keep. When you close a profitable trade, decide how much
          of the gain goes toward everyday spending.
        </p>
        <a href={'/demo?step=profit&split=' + share} className="landLink">
          Continue with this split <ArrowRight size={17} />
        </a>
      </div>
      <div className="splitBox">
        <div className="splitHead">
          <strong>$100 trading profit</strong>
          <span>Simulation</span>
        </div>
        <div className="splitTrack" aria-hidden="true">
          <i style={{ flex: card }} />
          <i style={{ flex: 60 }} />
          <i style={{ flex: kept }} />
        </div>
        <dl aria-live="polite">
          {(
            [
              ['Virtual card', card],
              ['Loan repayment', 60],
              ['Wallet', kept],
            ] as const
          ).map(([label, n]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>${n}</dd>
            </div>
          ))}
        </dl>
        <label htmlFor="profit-range">
          Card allocation <strong>{share}%</strong>
        </label>
        <input
          id="profit-range"
          type="range"
          min="0"
          max="40"
          step="5"
          value={share}
          onChange={(e) => {
            setShare(Number(e.target.value));
            tryPurchase(false);
          }}
          aria-valuetext={share + ' percent'}
        />
        <p>
          {share === 5
            ? 'Below the $9 top-up minimum. The $5 stays in your wallet.'
            : 'This example repays $60 first. Fees and interest are excluded.'}
        </p>
        <div className="coffeeExample">
          <button onClick={() => tryPurchase(!purchased)}>
            {purchased ? <RotateCcw size={17} /> : <Coffee size={18} />}{' '}
            {purchased ? 'Reset purchase' : 'Try an $18.40 café purchase'}
          </button>
          <div role="status">
            {purchased &&
              (card >= 18.4 ? (
                <>
                  <strong>${(card - 18.4).toFixed(2)} left on the card</strong>
                  <p>
                    $0.60 round-up + $0.37 reward = $0.97 queued toward SOL. The round-up needs
                    separate wallet funds.
                  </p>
                </>
              ) : (
                <p>Declined. Move the card allocation to 20% or more to cover $18.40.</p>
              ))}
          </div>
        </div>
      </div>
    </section>
  );
}
function Features() {
  const [active, setActive] = useState(0);
  return (
    <section id="features" className="landFeatures landSection">
      <div>
        <small>Features</small>
        <h2>
          One account for
          <br />
          earning and spending.
        </h2>
        <p>From a cross-chain transfer to the change from your next purchase.</p>
      </div>
      <div>
        {capabilities.map(({ name, line, text, Icon, url, cta }, i) => (
          <div className="capability" key={name}>
            <h3>
              <button
                onClick={() => setActive(active === i ? -1 : i)}
                aria-controls={'cap-' + i}
                aria-expanded={i === active}
              >
                <Icon size={22} />
                {name}
                {active === i ? <Minus size={20} /> : <Plus size={20} />}
              </button>
            </h3>
            <div id={'cap-' + i} hidden={i !== active}>
              <strong>{line}</strong>
              <p>{text}</p>
              <a href={url}>
                {cta} <ArrowUpRight size={15} />
              </a>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
function RecordedTest() {
  const rows = [
    ['Kamino deposit', '20.00 USDC', proof.deposit],
    ['First withdrawal', '10.30 USDC', proof.initial],
    ['Card purchase', '−$9.10', ''],
    ['Refill withdrawal', '9.38 USDC', proof.refill],
    ['Card balance restored', '$10.00', proof.confirm],
  ];
  return (
    <section id="proof" className="landProof landSection">
      <div>
        <small>Solana Devnet · Vibed Sandbox</small>
        <h2>From $0.90 back to $10.</h2>
        <p>
          A $9.10 purchase brought the card below its $1 threshold. DenPay redeemed 9.38 USDC from
          Kamino to cover the refill and a $0.28 fee.
        </p>
        <p>
          The test used principal. Devnet USDC stayed in the vault, while Vibed funded the refill
          from a separate sandbox balance.
        </p>
        <a className="landLink" href="/smart-account">
          Explore the smart account <ArrowUpRight size={17} />
        </a>
      </div>
      <div className="landReceipt">
        <div>
          Recorded test <span>DenPay</span>
        </div>
        {rows.map(([name, value, signature]) => {
          const line = (
            <>
              <span>{name}</span>
              <b>{value}</b>
              {signature ? <ArrowUpRight size={16} /> : <span />}
            </>
          );
          return signature ? (
            <a
              key={name}
              href={'https://explorer.solana.com/tx/' + signature + '?cluster=devnet'}
              target="_blank"
              rel="noreferrer"
            >
              {line}
            </a>
          ) : (
            <div key={name}>{line}</div>
          );
        })}
      </div>
    </section>
  );
}
export default function Landing() {
  const [open, toggle] = useState(false);
  return (
    <div
      className="landing"
      onKeyDown={(e) => {
        if (e.key === 'Escape') toggle(false);
      }}
    >
      <header className="landHeader landWrap">
        <a href="/" aria-label="DenPay home">
          <Brand />
        </a>
        <nav id="landing-links" aria-label="Main" data-open={open}>
          {sections.map(([label, href]) => (
            <a key={label} href={href} onClick={() => toggle(false)}>
              {label}
            </a>
          ))}
        </nav>
        <a href="/app" className="landButton outlineButton">
          Open app <ArrowUpRight size={17} />
        </a>
        <button
          type="button"
          className="landMenu"
          onClick={() => toggle(!open)}
          aria-controls="landing-links"
          aria-expanded={open}
          aria-label={open ? 'Close navigation' : 'Open navigation'}
        >
          {open ? <X /> : <Menu />}
        </button>
      </header>
      <main className="landWrap">
        <section className="landHero">
          <Ribbon />
          <div className="landCopy">
            <div className="landEyebrow">
              <span /> Solana Devnet · Vibed Sandbox
            </div>
            <h1>
              Let your <br />
              portfolio pay
              <br />
              for <em>your life.</em>
            </h1>
            <p>
              Deposit test USDC into Kamino. Spend with a virtual card. DenPay refills it automatically when the balance drops below $1.
            </p>
            <div className="landActions">
              <a className="landButton greenButton" href="/demo">
                Try a $9.10 purchase <ArrowRight size={19} />
              </a>
              <a href="#how">
                How it works <ArrowDown size={16} />
              </a>
            </div>
          </div>
          <CardStage />
        </section>
        <Integrations />
        <Split />
        <Features />
        <RecordedTest />
        <section className="landClose">
          <h2>
            Earn. Spend. <em>Reinvest.</em>
          </h2>
          <a className="landButton greenButton" href="/demo">
            Try DenPay without a wallet <ArrowRight size={18} />
          </a>
          <p>
            The demo is simulated. The app uses Solana Devnet and Vibed Sandbox credits.
          </p>
        </section>
      </main>
      <footer className="landWrap">
        <a href="/">
          <Brand />
        </a>
        <a href="/benchmarks">Benchmarks</a>
        <a href="https://github.com/pandu926/denpay" target="_blank" rel="noreferrer">
          GitHub <ArrowUpRight size={14} />
        </a>
        <a href="/app">
          Open app <ArrowUpRight size={14} />
        </a>
      </footer>
    </div>
  );
}
