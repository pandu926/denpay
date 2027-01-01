import { useState } from 'react';
import type { TerminalToken } from '../lib/vibedTerminal';
type Book = {
  cash: number;
  card: number;
  holdings: Record<string, { units: number; cost: number }>;
  events: string[];
};
const fresh: Book = { cash: 1000, card: 0, holdings: {}, events: [] };
const key = 'denpay.paper.v1';
const fmt = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 8 });
const usd = (v: number) => '$' + v.toFixed(2);
export function PaperOrder({ token }: { token: TerminalToken | null }) {
  const [book, update] = useState<Book>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(key) ?? 'null') ?? fresh;
    } catch {
      return fresh;
    }
  });
  const [buy, side] = useState(true);
  const [input, change] = useState('100');
  const [share, setShare] = useState(35);
  const held = book.holdings[token?.mint ?? ''] ?? { units: 0, cost: 0 };
  const n = Number(input),
    price = token?.price ?? 0;
  const fee = n * 0.007;
  const out = buy ? (n - fee) / price : (n - fee) * price;
  const basis = held.units ? (n * held.cost) / held.units : 0;
  const profit = buy ? 0 : out - basis;
  const card = (Math.max(0, profit) * share) / 100;
  const valid =
    !!token &&
    price > 0 &&
    n > 0 &&
    Number.isFinite(out) &&
    out > 0 &&
    n <= (buy ? book.cash : held.units);
  function save(next: Book) {
    update(next);
    try {
      sessionStorage.setItem(key, JSON.stringify(next));
    } catch {}
  }
  function trade() {
    if (!valid || !token) return;
    const units = buy ? held.units + out : held.units - n;
    const cost = buy ? held.cost + n : Math.max(0, held.cost - basis);
    const event = buy
      ? 'Bought ' + fmt(out) + ' ' + token.symbol + ' for ' + usd(n)
      : 'Sold ' + fmt(n) + ' ' + token.symbol + ' for ' + usd(out) + ' · ' + usd(card) + ' to card';
    save({
      cash: book.cash + (buy ? -n : out - card),
      card: book.card + card,
      holdings: { ...book.holdings, [token.mint]: { units, cost } },
      events: [event, ...book.events].slice(0, 10),
    });
  }
  function switchSide(next: boolean) {
    side(next);
    change(next ? '100' : '');
  }
  return (
    <div className="paperOrder">
      <div className="row">
        <strong>Paper trading</strong>
        <button
          onClick={() => {
            save(fresh);
            switchSide(true);
          }}
        >
          Reset
        </button>
      </div>
      <div className="row">
        <span>Test cash</span>
        {usd(book.cash)}
      </div>
      <div className="row">
        <span>Position</span>
        {fmt(held.units)} {token?.symbol}
      </div>
      <div className="qtabs">
        {['Buy', 'Sell'].map((s, i) => (
          <button key={s} onClick={() => switchSide(i === 0)} aria-pressed={buy === (i === 0)}>
            {s}
          </button>
        ))}
      </div>
      <label className="qinput">
        <input
          aria-label={buy ? 'USDC amount' : 'Token amount'}
          inputMode="decimal"
          value={input}
          onChange={(e) => change(e.target.value)}
        />
        {buy ? 'USDC' : token?.symbol}
      </label>
      <div className="row">
        {(buy ? [10, 25, 100, 500] : [25, 50, 75, 100]).map((v) => (
          <button
            key={v}
            onClick={() =>
              change(String(buy ? v : v === 100 ? held.units : (held.units * v) / 100))
            }
          >
            {buy ? '$' + v : v + '%'}
          </button>
        ))}
      </div>
      <div className="row">
        <span>Receive</span>
        {valid ? (buy ? fmt(out) + ' ' + token?.symbol : usd(out)) : '—'}
      </div>
      <div className="row">
        <span>Trading fee</span>0.7%
      </div>
      {!buy && (
        <>
          <label className="range">
            Route {share}% of gains to paper card
            <input
              aria-label="Profit to paper card"
              type="range"
              min="0"
              max="100"
              step="5"
              value={share}
              onChange={(e) => setShare(+e.target.value)}
            />
          </label>
          <div className="row">
            <span>Realized P&amp;L</span>
            {valid ? usd(profit) : '—'}
          </div>
        </>
      )}
      <button disabled={!valid} className="qprimary" onClick={trade}>
        Simulate {buy ? 'buy' : 'sell'}
      </button>
      <div className="row">
        <span>Paper card</span>
        {usd(book.card)}
      </div>
      <p>Uses the displayed price. No wallet orders or Vibed card credits.</p>
      <a href="#profit" className="textlink">
        Explore profit routing ↗
      </a>
      <div aria-live="polite">
        {book.events.map((e, i) => (
          <div className="paperLog" key={i}>
            {e}
          </div>
        ))}
      </div>
    </div>
  );
}
