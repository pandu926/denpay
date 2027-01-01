import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Brand } from './Navbar';
import { detectSolanaWallets } from '../lib/wallets';
import { instruction, sandbox, unit } from '../lib/smart';
import { accounts, earnIx, position, reserve } from '../lib/earn';
import { proof } from '../lib/earnProof';

type Client = Awaited<ReturnType<typeof sandbox>>;
type WalletPosition = Awaited<ReturnType<typeof position>>;
const amount = (n: number) =>
  (n / unit).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
const explorer = (id: string, type = 'tx') =>
  'https://explorer.solana.com/' + type + '/' + id + '?cluster=devnet';

export default function DevnetEarn({ local }: { local: boolean }) {
  const [client, setClient] = useState<Client>();
  const [data, setData] = useState<WalletPosition>();
  const [input, setInput] = useState('1');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [sig, setSig] = useState('');
  const n = Math.round(Number(input) * unit);
  const valid = /^\d+(\.\d{1,6})?$/.test(input) && Number.isSafeInteger(n) && n > 0;
  async function run(
    action:
      'refresh' | 'open_earn' | 'supply_usdc' | 'redeem_usdc' | 'release_usdc' | 'revoke_card',
  ) {
    setBusy(true);
    setNotice('');
    try {
      let c = client;
      if (!c) {
        const provider = detectSolanaWallets().find((w) => w.installed)?.provider;
        if (!provider) throw Error('Select Devnet in a Solana browser wallet first.');
        c = await sandbox(provider);
        setClient(c);
      }
      const { rpc, owner } = c;
      if (action !== 'refresh') {
        const ixs = [];
        if (action === 'open_earn' && !(await rpc.getAccountInfo(c.state)))
          ixs.push(await instruction(owner, ['open']));
        const args =
          action === 'supply_usdc' || action === 'redeem_usdc'
            ? [n, n]
            : action === 'release_usdc'
              ? [n]
              : [];
        ixs.push(await earnIx(owner, owner, action, ...args));
        setSig(await c.submit(ixs));
      }
      setData(await position(rpc, owner));
    } catch (e) {
      setNotice(String(e).split('\n')[0].slice(0, 170));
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
          <span className="text-[var(--lime)]">Solana Devnet</span>
        </nav>
      </header>
      <main>
        <section className="proofIntro mb-7">
          <h1>Smart account</h1>
          <p>
            Supply Circle test USDC to Kamino. Withdraw to the same wallet. Devnet SOL covers
            account rent and fees.
          </p>
        </section>
        <div className="grid gap-5 md:grid-cols-2">
          <section className="panel gap-4">
            <div className="row">
              <h2>Kamino Earn</h2>
              <a
                className="textlink"
                href={explorer(reserve.toBase58(), 'address')}
                target="_blank"
                rel="noreferrer"
              >
                Reserve <ArrowUpRight size={15} />
              </a>
            </div>
            <fieldset disabled={busy} className="grid gap-4 min-w-0">
              {!client ? (
                <>
                  <p>
                    Connect a test wallet to open your vault. The card example uses a separate demo
                    account.
                  </p>
                  <button className="btn primary" onClick={() => run('refresh')}>
                    Connect Devnet wallet
                  </button>
                  <a
                    href="https://faucet.circle.com/"
                    className="textlink"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Get test USDC <ArrowUpRight size={15} />
                  </a>
                </>
              ) : (
                <>
                  <div className="row">
                    <a
                      className="textlink"
                      href={explorer(accounts(client.owner).earn.toBase58(), 'address')}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {client.owner.toBase58().slice(0, 6)}…{client.owner.toBase58().slice(-5)}
                    </a>
                    <button className="textlink" onClick={() => run('refresh')}>
                      Refresh
                    </button>
                  </div>
                  {data === null ? (
                    <button className="btn primary" onClick={() => run('open_earn')}>
                      Open Earn vault
                    </button>
                  ) : (
                    data && (
                      <>
                        {(
                          [
                            ['Wallet USDC', data.wallet],
                            ['Kamino receipt tokens', data.shares],
                            ['Redeemed USDC in vault', data.cash],
                          ] as const
                        ).map(([label, value]) => (
                          <div className="row receiptLine" key={label}>
                            <span>{label}</span>
                            <b>{amount(value)}</b>
                          </div>
                        ))}
                        <label className="text-sm">
                          Amount
                          <input
                            className="block rounded-lg bg-black/20 w-full p-3 mt-2"
                            value={input}
                            inputMode="decimal"
                            onChange={(e) => setInput(e.target.value)}
                          />
                        </label>
                        <div className="flex flex-wrap gap-2">
                          <button
                            className="btn primary"
                            disabled={!valid || n > data.wallet}
                            onClick={() => run('supply_usdc')}
                          >
                            Supply USDC
                          </button>
                          <button
                            className="btn"
                            disabled={!valid || n > data.shares}
                            onClick={() => run('redeem_usdc')}
                          >
                            Redeem receipts
                          </button>
                          {data.cash > 0 && (
                            <button
                              className="btn"
                              disabled={!valid || n > data.cash}
                              onClick={() => run('release_usdc')}
                            >
                              Return vault USDC
                            </button>
                          )}
                          {data.expiry > 0 && (
                            <button className="btn" onClick={() => run('revoke_card')}>
                              Revoke refill
                            </button>
                          )}
                        </div>
                        <p className="text-sm">
                          Supply and redemption require at least one output unit per input unit. A
                          different exchange rate may block the transaction.
                        </p>
                      </>
                    )
                  )}
                </>
              )}
            </fieldset>
            <div role="status" className="break-words text-sm">
              {busy ? 'Waiting for Devnet…' : notice}
            </div>
            {sig && (
              <a className="textlink" target="_blank" rel="noreferrer" href={explorer(sig)}>
                View last transaction <ArrowUpRight size={15} />
              </a>
            )}
          </section>
          <section className="panel gap-3">
            <div className="row">
              <h2>Card refill</h2>
              <small>Recorded test</small>
            </div>
            <div className="text-4xl tracking-tight mt-2">
              $0.90 → <span className="text-[var(--lime)]">$10.00</span>
            </div>
            <p>A $9.10 purchase took the Vibed sandbox card below its $1 threshold.</p>
            {[
              ['Kamino deposit', '20.00 USDC', proof.deposit],
              ['First withdrawal', '10.30 USDC', proof.initial],
              ['Automatic withdrawal', '9.38 USDC', proof.refill],
              ['Refill confirmed', '$9.10', proof.confirm],
            ].map(([label, value, tx]) => (
              <a
                key={tx}
                className="row receiptLine gap-2"
                target="_blank"
                rel="noreferrer"
                href={explorer(tx)}
              >
                <span>{label}</span>
                <b className="flex gap-1 items-center">
                  {value}
                  <ArrowUpRight size={14} />
                </b>
              </a>
            ))}
            <p className="text-sm">
              The demo wallet allowed principal spending. Withdrawn USDC remained in its vault.
              Vibed credited the card from a separate sandbox balance. The refill included a $0.28
              fee.
            </p>
          </section>
        </div>
        {local && (
          <a className="textlink mt-6" href="/smart-account?local">
            Local simulator
          </a>
        )}
      </main>
    </div>
  );
}
