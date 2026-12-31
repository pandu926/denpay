import { VirtualCard } from './VirtualCard';
import React, { useEffect, useState } from 'react';
import {
  Check,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  Send,
  Smartphone,
  Snowflake,
  Unlock,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { apiRequest, verifyFinalized } from '../lib/api';
import { VibedTerminalClient } from '../lib/vibedTerminal';
import { signBase64SolanaTx } from '../lib/wallets';

interface VaultViewProps {
  initialSection: VaultSubTab;
  signedIn: boolean;
  verification: boolean;
  sandbox: boolean;
  accent: string;
  vaultData: any;
  cards: any[];
  dcaData: any;
  botUsername: string;
  terminalClient: VibedTerminalClient;
  solanaWallet: string | null;
  solanaProvider: any;
  onRefreshAll: () => Promise<void>;
}

type VaultSubTab = 'manage' | 'rules' | 'orders' | 'dca';

export const VaultView: React.FC<VaultViewProps> = ({
  initialSection,
  signedIn,
  verification,
  sandbox,
  accent,
  vaultData,
  cards,
  dcaData,
  botUsername,
  terminalClient,
  solanaWallet,
  solanaProvider,
  onRefreshAll,
}) => {
  const [subTab, setSubTab] = useState<VaultSubTab>(initialSection);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const activeCard = cards.find((c) => c.vibed_card_id === selectedCardId) || cards[0] || null;

  const [cardType, setCardType] = useState<'online' | 'standard'>('online');
  const [label, setLabel] = useState('DenPay Virtual Card');
  const [phone, setPhone] = useState('');
  const [firstTopup, setFirstTopup] = useState('50');

  const profile = vaultData?.profile;
  const [editFloor, setEditFloor] = useState('1000');
  const [editMaxDd, setEditMaxDd] = useState('15');
  const [editHarvestSplit, setEditHarvestSplit] = useState('35');
  const [editCashback, setEditCashback] = useState('2');
  const [editRoundup, setEditRoundup] = useState(true);
  const [editAutoFreeze, setEditAutoFreeze] = useState(true);
  const [editDcaSymbol, setEditDcaSymbol] = useState('SOL');
  const [editDcaMint, setEditDcaMint] = useState('So11111111111111111111111111111111111111112');

  useEffect(() => {
    if (!profile) return;
    setEditFloor(String(Number(profile.principal_floor_usd ?? 1000)));
    setEditMaxDd(String(Math.round(Number(profile.max_drawdown_pct ?? 0.15) * 100)));
    setEditHarvestSplit(
      String(Math.round(Number(profile.harvest_split_to_card_pct ?? 0.35) * 100)),
    );
    setEditCashback(String(Math.round(Number(profile.spend_dca_cashback_pct ?? 0.02) * 100)));
    setEditRoundup(Boolean(profile.spend_dca_roundup_enabled));
    setEditAutoFreeze(Boolean(profile.auto_freeze_enabled));
    setEditDcaSymbol(profile.dca_target_symbol || 'SOL');
    setEditDcaMint(profile.dca_target_mint || 'So11111111111111111111111111111111111111112');
  }, [profile]);

  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const [revealed, setRevealed] = useState<any>(null);
  const [walletLink, setWalletLink] = useState<any>(null);
  const [otpCodes, setOtpCodes] = useState<any[]>([]);
  const [cardTxs, setCardTxs] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [credits, setCredits] = useState<any>({ total_credit_usd: 0 });
  const [merchant, setMerchant] = useState('BLUE BOTTLE COFFEE');
  const [spendAmt, setSpendAmt] = useState('18.40');
  const [shockPct, setShockPct] = useState<number>(-25);
  const [tgLink, setTgLink] = useState<string | null>(null);

  const loadAux = async () => {
    try {
      const [p, cr] = await Promise.all([
        apiRequest<any>('/api/cards/payments'),
        apiRequest<any>('/api/cards/credits'),
      ]);
      setPayments(p.payments || []);
      setCredits(cr);
      if (activeCard?.vibed_card_id) {
        const tx = await apiRequest<any>(
          `/api/cards/${activeCard.vibed_card_id}/transactions`,
        ).catch(() => ({ transactions: { data: [] } }));
        setCardTxs(tx.transactions?.data || []);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadAux();
  }, [activeCard?.vibed_card_id]);

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setErr(null);
    setMsg(null);
    try {
      await fn();
    } catch (e: any) {
      setErr(e.message || 'Operation failed');
    } finally {
      setBusy(null);
    }
  };

  const mint = profile?.dca_target_mint;
  const batch = (dcaData?.items || []).filter(
    (it: any) => it.status !== 'executed' && it.target_mint === mint,
  );
  const batchUsd =
    batch.reduce((sum: number, it: any) => sum + Math.round(Number(it.accrued_usd) * 100), 0) / 100;
  const key = 'denpay-buy-' + solanaWallet;
  const [pending, setPending] = useState<any>(() =>
    JSON.parse(sessionStorage.getItem(key) || 'null'),
  );
  async function finish(item: any) {
    await verifyFinalized('/api/vault/dca/execute', item);
    setPending(null);
    sessionStorage.removeItem(key);
    setMsg('Wallet purchase verified.');
    await onRefreshAll();
  }
  const handleExecuteDca = () =>
    runAction('dca', async () => {
      if (pending) return finish(pending);
      const usdAmt = batchUsd;
      const ids = batch.map((it: any) => it.id);
      if (usdAmt < 1) throw new Error('Minimum $1.00 required to execute DCA swap.');
      if (!sandbox && signedIn && solanaWallet && solanaProvider) {
        const built = await terminalClient.buildTrade({
          wallet: solanaWallet,
          mint: profile?.dca_target_mint || 'So11111111111111111111111111111111111111112',
          side: 'buy',
          usd: Number(usdAmt.toFixed(2)),
        });
        const signed = await signBase64SolanaTx(solanaProvider, built.transaction);
        const sub = await terminalClient.submitTrade({
          wallet: solanaWallet,
          mint: profile?.dca_target_mint || 'So11111111111111111111111111111111111111112',
          signed_transaction: signed,
          fingerprint: built.fingerprint,
        });
        const item = { mint, ids, signature: sub.signature, on_chain: true };
        sessionStorage.setItem(key, JSON.stringify(item));
        setPending(item);
        return finish(item);
      } else {
        const res = await apiRequest<any>('/api/vault/dca/execute', {
          method: 'POST',
          body: JSON.stringify({ mint, ids, on_chain: false }),
        });
        setMsg(`Simulation recorded for ${res.executed_rows} entries.`);
      }
      await onRefreshAll();
    });

  useEffect(() => {
    if (!otpCodes.length && !walletLink) return;
    const timeout = setTimeout(() => {
      setOtpCodes([]);
      setWalletLink(null);
    }, 30000);
    return () => clearTimeout(timeout);
  }, [otpCodes, walletLink]);
  const issueForm = (
    <div className="min-w-0 space-y-3 lg:col-span-5">
      <div className="text-xs font-semibold text-white">New virtual card</div>
      <select
        aria-label="Card type"
        value={cardType}
        onChange={(e) => setCardType(e.target.value as any)}
        className="w-full rounded-lg border border-white/[0.1] bg-[#050507] px-3 py-2 text-xs text-white"
      >
        <option value="online">Online virtual card</option>
        <option value="standard">Standard virtual card</option>
      </select>
      <input
        aria-label="Card name"
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        className="w-full rounded-lg border border-white/[0.1] bg-[#050507] px-3 py-2 text-xs text-white"
      />
      {cardType === 'standard' && (
        <input
          placeholder="Phone with country code"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          className="w-full rounded-lg border border-white/[0.1] bg-[#050507] px-3 py-2 font-mono text-xs text-white"
        />
      )}
      <label htmlFor="initialAmount">Initial amount (USD)</label>
      <input
        id="initialAmount"
        type="number"
        aria-label="Initial amount in USD"
        value={firstTopup}
        onChange={(e) => setFirstTopup(e.target.value)}
        className="w-full rounded-lg border border-white/[0.1] bg-[#050507] px-3 py-2 font-mono text-xs text-white"
      />
      <button
        onClick={() =>
          runAction('issue', async () => {
            const res = await apiRequest<any>('/api/cards/issue', {
              method: 'POST',
              body: JSON.stringify({
                card_type: cardType,
                label,
                phone: cardType === 'standard' ? phone : undefined,
                first_topup_usd: Number(firstTopup),
              }),
            });
            setRevealed(null);
            setWalletLink(null);
            setOtpCodes([]);
            setSelectedCardId(res.vibed_card_id);
            setMsg('Card request received.');
            await onRefreshAll();
            await loadAux();
          })
        }
        disabled={
          busy !== null || !(Number(firstTopup) > 0) || (cardType === 'standard' && !phone.trim())
        }
        className="w-full rounded-lg py-2.5 text-xs font-semibold text-[#050507]"
        style={{ backgroundColor: accent }}
      >
        {busy === 'issue' ? 'Issuing...' : sandbox ? 'Create test card' : 'Request virtual card'}
      </button>
    </div>
  );
  return (
    <div className="vaultPage">
      {err && (
        <div
          role="alert"
          className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          {err}
        </div>
      )}
      {msg && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200"
        >
          <Check className="size-3.5 shrink-0" />
          <span>{msg}</span>
        </div>
      )}

      <div className="vaultTabs">
        <div className="flex flex-wrap gap-1">
          {(
            [
              ['manage', 'Cards'],
              ['rules', 'Rules'],
              ['orders', `Payments`],
              ['dca', `Pending buys`],
            ] as [VaultSubTab, string][]
          ).map(([k, lbl]) => (
            <button
              disabled={busy !== null}
              key={k}
              onClick={() => {
                setSubTab(k);
                setRevealed(null);
                setOtpCodes([]);
                setWalletLink(null);
                setErr(null);
                setMsg(null);
              }}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                subTab === k ? 'bg-white/12 text-white' : 'text-[#737882] hover:text-white'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>
      {subTab === 'manage' && (
        <>
          {' '}
          <div className="vaultTop">
            <div className="grid gap-6 lg:grid-cols-12">
              {/* Left: Virtual Card & Crash Shield */}
              <div className="surface-panel min-w-0 rounded-2xl p-5 sm:p-6 lg:col-span-6">
                <div className="flex items-center justify-between">
                  <h1 className="text-base font-semibold text-white">Virtual card</h1>
                  <button
                    aria-label="Refresh cards"
                    onClick={async () => {
                      await onRefreshAll();
                      await loadAux();
                    }}
                    className="rounded-lg border border-white/[0.08] p-1.5 text-[#8e929b] hover:text-white"
                  >
                    <RefreshCw className="size-3.5" />
                  </button>
                </div>

                {cards.length > 1 && (
                  <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1">
                    {cards.map((c) => (
                      <button
                        disabled={busy !== null}
                        key={c.vibed_card_id}
                        onClick={() => {
                          setSelectedCardId(c.vibed_card_id);
                          setOtpCodes([]);
                          setRevealed(null);
                          setWalletLink(null);
                        }}
                        className={`shrink-0 rounded-md border px-2.5 py-1 font-mono text-[11px] ${
                          activeCard?.vibed_card_id === c.vibed_card_id
                            ? 'border-white/25 bg-white/10 text-white'
                            : 'border-white/[0.08] text-[#737882]'
                        }`}
                      >
                        {c.label} · ${Number(c.balance_usd).toFixed(2)}
                      </button>
                    ))}
                  </div>
                )}

                <VirtualCard card={activeCard} revealed={revealed} />
                <div className="row text-sm">
                  <span>
                    {activeCard?.frozen ? 'Frozen' : activeCard?.status || 'No card issued'}
                  </span>
                  {activeCard && <b>${Number(activeCard.balance_usd).toFixed(2)}</b>}
                </div>
                {revealed?.details_url && (
                  <a href={revealed.details_url} target="_blank" rel="noreferrer">
                    View card details
                  </a>
                )}
                {sandbox && (
                  <details className="mt-5 text-sm">
                    <summary>Market simulation</summary>
                    <div className="mt-3 space-y-2">
                      <button
                        onClick={() =>
                          runAction('recover', async () => {
                            const res = await apiRequest<any>('/api/vault/recover', {
                              method: 'POST',
                            });
                            setMsg(
                              `Resumed ${res.unfrozen_vibed_cards?.length || 0} virtual card(s).`,
                            );
                            await onRefreshAll();
                          })
                        }
                        disabled={busy !== null}
                        className="w-full rounded-lg py-2.5 text-xs font-semibold text-[#050507]"
                        style={{ backgroundColor: accent }}
                      >
                        Reset simulation
                      </button>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() =>
                            runAction('crash', async () => {
                              const res = await apiRequest<any>('/api/vault/simulate-crash', {
                                method: 'POST',
                                body: JSON.stringify({ shock_pct: shockPct / 100 }),
                              });
                              setMsg(
                                `Risk state: ${res.evaluation.new_state.toUpperCase()} (${
                                  res.frozen_vibed_cards?.length || 0
                                } paused).`,
                              );
                              await onRefreshAll();
                            })
                          }
                          disabled={busy !== null}
                          className="shrink-0 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-200"
                        >
                          Simulate {shockPct}%
                        </button>
                        <input
                          type="range"
                          min={-50}
                          max={-10}
                          step={5}
                          value={shockPct}
                          onChange={(e) => setShockPct(Number(e.target.value))}
                          className="min-w-0 flex-1 accent-rose-500"
                        />
                      </div>
                    </div>
                  </details>
                )}
              </div>

              {/* Right: Quick Controls + Telegram */}
              <div className="min-w-0 space-y-5 lg:col-span-6">
                {!activeCard && <div className="surface-panel p-6">{issueForm}</div>}
                {activeCard && (
                  <div className="surface-panel rounded-2xl p-5 sm:p-6">
                    <h2 className="text-sm font-semibold text-white">Card controls</h2>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <button
                        onClick={() =>
                          revealed
                            ? setRevealed(null)
                            : activeCard &&
                              runAction('reveal', async () => {
                                const res = await apiRequest<any>(
                                  `/api/cards/${activeCard.vibed_card_id}/reveal`,
                                );
                                setRevealed(res.card);
                                setTimeout(() => setRevealed(null), 30000);
                              })
                        }
                        disabled={!activeCard || busy !== null}
                        className="flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.1] py-2 text-xs text-white hover:bg-white/[0.04] disabled:opacity-35"
                      >
                        {revealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                        {revealed ? 'Hide' : 'Reveal'}
                      </button>
                      <button
                        onClick={() =>
                          activeCard &&
                          runAction('freeze', async () => {
                            const act = activeCard.frozen ? 'unfreeze' : 'freeze';
                            await apiRequest(`/api/cards/${activeCard.vibed_card_id}/${act}`, {
                              method: 'POST',
                            });
                            setMsg(`Card ${act === 'freeze' ? 'paused' : 'resumed'}.`);
                            await onRefreshAll();
                          })
                        }
                        disabled={!activeCard || busy !== null}
                        className="flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.1] py-2 text-xs text-white hover:bg-white/[0.04] disabled:opacity-35"
                      >
                        {activeCard?.frozen ? (
                          <>
                            <Unlock className="size-3.5 text-emerald-400" /> Resume
                          </>
                        ) : (
                          <>
                            <Snowflake className="size-3.5 text-sky-400" /> Freeze
                          </>
                        )}
                      </button>
                      <button
                        onClick={() =>
                          activeCard &&
                          runAction('wallet', async () => {
                            const res = await apiRequest<any>(
                              `/api/cards/${activeCard.vibed_card_id}/wallet-code`,
                              { method: 'POST' },
                            );
                            setWalletLink(res.wallet);
                          })
                        }
                        disabled={!activeCard || activeCard.card_type === 'online' || busy !== null}
                        className="flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.1] py-2 text-xs text-white hover:bg-white/[0.04] disabled:opacity-35"
                      >
                        <Smartphone className="size-3.5" /> Apple / G Pay
                      </button>
                      <button
                        onClick={() =>
                          activeCard &&
                          runAction('codes', async () => {
                            const res = await apiRequest<any>(
                              `/api/cards/${activeCard.vibed_card_id}/codes`,
                            );
                            setOtpCodes(res.codes?.codes || []);
                            setMsg(
                              res.codes?.codes?.length ? 'Codes received.' : 'No recent codes.',
                            );
                          })
                        }
                        disabled={!activeCard || busy !== null}
                        className="flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.1] py-2 text-xs text-white hover:bg-white/[0.04] disabled:opacity-35"
                      >
                        <KeyRound className="size-3.5" /> 3DS Codes
                      </button>
                    </div>

                    {walletLink?.wallet_link && (
                      <div className="mt-3 flex items-center gap-3 rounded-lg border border-white/[0.1] bg-[#050507] p-3">
                        <div className="rounded bg-white p-1.5">
                          <QRCodeSVG value={walletLink.wallet_link} size={70} />
                        </div>
                        <a
                          href={walletLink.wallet_link}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs text-emerald-400 underline"
                        >
                          Open Apple / Google Pay link ↗
                        </a>
                      </div>
                    )}

                    {otpCodes.length > 0 && (
                      <div className="mt-3 rounded-lg border border-white/[0.1] bg-[#050507] p-2.5 font-mono text-xs text-white">
                        3DS OTP: {otpCodes.map((c) => c.code).join(', ')}
                      </div>
                    )}

                    {sandbox && (
                      <div className="mt-4 border-t border-white/[0.06] pt-4">
                        <div className="text-[11px] font-medium text-[#8e929b]">Test purchase</div>
                        <div className="mt-2 flex min-w-0 gap-2">
                          <input
                            aria-label="Merchant"
                            value={merchant}
                            onChange={(e) => setMerchant(e.target.value)}
                            className="min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-[#050507] px-2.5 py-1.5 text-xs text-white"
                          />
                          <input
                            type="number"
                            aria-label="Purchase amount"
                            value={spendAmt}
                            onChange={(e) => setSpendAmt(e.target.value)}
                            className="w-20 shrink-0 rounded-lg border border-white/[0.08] bg-[#050507] px-2 py-1.5 font-mono text-xs text-white"
                          />
                          <button
                            onClick={() =>
                              activeCard &&
                              runAction('spend', async () => {
                                const res = await apiRequest<any>(
                                  `/api/sandbox/cards/${activeCard.vibed_card_id}/spend`,
                                  {
                                    method: 'POST',
                                    body: JSON.stringify({
                                      amount_usd: parseFloat(spendAmt),
                                      merchant,
                                    }),
                                  },
                                );
                                setMsg(
                                  res.blocked_by_circuit_breaker
                                    ? `Declined $${spendAmt} — virtual card paused.`
                                    : `Simulation: ${res.effective_outcome}. Queued: $${res.dca_accrual?.total_added_usd ?? 0}.`,
                                );
                                await onRefreshAll();
                                await loadAux();
                              })
                            }
                            disabled={
                              !activeCard ||
                              busy !== null ||
                              !merchant.trim() ||
                              !(Number(spendAmt) > 0)
                            }
                            className="shrink-0 rounded-lg bg-[#f5f5f7] px-3 py-1.5 text-xs font-semibold text-[#050507] disabled:opacity-35"
                          >
                            Simulate
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="surface-panel rounded-2xl p-5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-sm font-semibold text-white">
                      <Send className="size-3.5 text-[#8e929b]" />
                      Telegram (@{botUsername})
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      onClick={() =>
                        runAction('tg', async () => {
                          const res = await apiRequest<any>('/api/telegram/link-token', {
                            method: 'POST',
                          });
                          setTgLink(res.deep_link);
                        })
                      }
                      className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/[0.04]"
                    >
                      Link Telegram
                    </button>
                    <a
                      href={`https://t.me/${botUsername}`}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-lg border border-white/[0.08] px-3 py-1.5 text-xs text-[#8e929b] hover:text-white"
                    >
                      Open Bot ↗
                    </a>
                  </div>
                  {tgLink && (
                    <a
                      href={tgLink}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-2 block truncate font-mono text-[11px] text-emerald-400 underline"
                    >
                      Continue in Telegram ↗
                    </a>
                  )}
                </div>
              </div>
            </div>
          </div>
        </>
      )}
      <div className="surface-panel p-5 sm:p-6">
        {subTab === 'manage' && (
          <div className="mt-5 grid gap-6 lg:grid-cols-12">
            {activeCard && issueForm}
            <div className={activeCard ? 'min-w-0 lg:col-span-7' : 'lg:col-span-12'}>
              <div className="text-xs font-semibold text-white">Card transactions</div>
              <div className="mt-3 divide-y divide-white/[0.06] rounded-xl border border-white/[0.07] bg-[#050507]">
                {cardTxs.length === 0 ? (
                  <div className="p-5 text-xs text-[#5c606a]">No transactions yet.</div>
                ) : (
                  cardTxs.slice(0, 8).map((t: any, i: number) => (
                    <div
                      key={t.id || i}
                      className="flex items-center justify-between px-4 py-3 text-xs"
                    >
                      <div>
                        <div className="font-medium text-white">{t.description || t.merchant}</div>
                        <div className="text-[10px] text-[#737882]">{t.status}</div>
                      </div>
                      <span className="font-mono text-white">
                        ${Math.abs(Number(t.amount_usd || 0)).toFixed(2)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {subTab === 'rules' && (
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label htmlFor="editFloor">Principal target (USD)</label>
              <input
                id="editFloor"
                type="number"
                value={editFloor}
                onChange={(e) => setEditFloor(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#050507] px-3 py-2 font-mono text-xs text-white"
              />
            </div>
            <div>
              <label htmlFor="editMaxDd">Drawdown threshold (%)</label>
              <input
                id="editMaxDd"
                type="number"
                value={editMaxDd}
                onChange={(e) => setEditMaxDd(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#050507] px-3 py-2 font-mono text-xs text-white"
              />
            </div>
            <div>
              <label htmlFor="editHarvestSplit">Target allocation to card (%)</label>
              <input
                id="editHarvestSplit"
                type="number"
                value={editHarvestSplit}
                onChange={(e) => setEditHarvestSplit(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#050507] px-3 py-2 font-mono text-xs text-white"
              />
            </div>
            <div>
              <label htmlFor="editCashback">Purchase allocation (%)</label>
              <input
                id="editCashback"
                type="number"
                value={editCashback}
                onChange={(e) => setEditCashback(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#050507] px-3 py-2 font-mono text-xs text-white"
              />
            </div>
            <div>
              <label htmlFor="editDcaSymbol">Token symbol</label>
              <input
                id="editDcaSymbol"
                value={editDcaSymbol}
                onChange={(e) => setEditDcaSymbol(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#050507] px-3 py-2 font-mono text-xs text-white"
              />
            </div>
            <div>
              <label htmlFor="editDcaMint">Token mint address</label>
              <input
                id="editDcaMint"
                value={editDcaMint}
                onChange={(e) => setEditDcaMint(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#050507] px-3 py-2 font-mono text-xs text-white"
              />
            </div>
            <div className="flex flex-wrap items-center gap-4 sm:col-span-2 lg:col-span-3">
              <label className="flex items-center gap-2 text-xs text-[#c4c9d2]">
                <input
                  type="checkbox"
                  checked={editRoundup}
                  onChange={(e) => setEditRoundup(e.target.checked)}
                  className="accent-emerald-400"
                />
                Round up to the next dollar
              </label>
              <label className="flex items-center gap-2 text-xs text-[#c4c9d2]">
                <input
                  type="checkbox"
                  checked={editAutoFreeze}
                  onChange={(e) => setEditAutoFreeze(e.target.checked)}
                  className="accent-emerald-400"
                />
                Auto-freeze
              </label>
              <button
                onClick={() =>
                  runAction('rules', async () => {
                    await apiRequest('/api/vault/config', {
                      method: 'PUT',
                      body: JSON.stringify({
                        principal_floor_usd: parseFloat(editFloor),
                        max_drawdown_pct: parseFloat(editMaxDd) / 100,
                        harvest_split_to_card_pct: parseFloat(editHarvestSplit) / 100,
                        spend_dca_cashback_pct: parseFloat(editCashback) / 100,
                        spend_dca_roundup_enabled: editRoundup,
                        auto_freeze_enabled: editAutoFreeze,
                        dca_target_symbol: editDcaSymbol,
                        dca_target_mint: editDcaMint,
                      }),
                    });
                    setMsg('Rules saved.');
                    await onRefreshAll();
                  })
                }
                disabled={!profile || busy !== null}
                className="btn primary sm:ml-auto"
              >
                Save changes
              </button>
            </div>
          </div>
        )}

        {subTab === 'orders' && (
          <div className="mt-5 grid gap-5 lg:grid-cols-12">
            <div className="min-w-0 space-y-2 lg:col-span-8">
              {payments.length === 0 ? (
                <div className="text-xs text-[#5c606a]">No checkout orders yet.</div>
              ) : (
                payments.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#050507] px-4 py-3 font-mono text-xs"
                  >
                    <div>
                      <div className="text-white">
                        {p.purpose.toUpperCase()} · ${Number(p.amount_usd).toFixed(2)}
                      </div>
                      <div className="text-[10px] text-[#5c606a]">{p.id}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] uppercase text-[#8e929b]">{p.status}</span>
                      {!sandbox && p.status === 'waiting' && p.checkout_url && (
                        <a
                          href={p.checkout_url}
                          rel="noreferrer"
                          target="_blank"
                          className="textlink"
                        >
                          Checkout
                        </a>
                      )}
                      {sandbox && p.status === 'waiting' && (
                        <button
                          onClick={() =>
                            runAction(`pay_${p.id}`, async () => {
                              await apiRequest(`/api/sandbox/payments/${p.id}/pay`, {
                                method: 'POST',
                              });
                              setMsg('Payment simulation submitted.');
                              await onRefreshAll();
                              await loadAux();
                            })
                          }
                          className="rounded bg-[#f5f5f7] px-2.5 py-1 text-[11px] font-semibold text-[#050507]"
                        >
                          Simulate payment
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
            <div className="rounded-lg border border-white/[0.08] bg-[#050507] p-4 lg:col-span-4">
              <div className="font-mono text-[10px] uppercase text-[#737882]">Payment credits</div>
              <div className="mt-1 font-mono text-2xl font-semibold text-white">
                ${Number(credits.total_credit_usd ?? 0).toFixed(2)}
              </div>
              <p className="mt-1 text-[11px] text-[#737882]">
                Credits recorded for incomplete payments.
              </p>
            </div>
          </div>
        )}

        {subTab === 'dca' && (
          <div className="mt-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-white/[0.08] bg-[#050507] p-4">
              <div>
                <div className="text-xs text-[#8e929b]">Selected token · $1 minimum</div>
                <div className="mt-1 font-mono text-2xl font-semibold text-white">
                  ${batchUsd.toFixed(2)} → {profile?.dca_target_symbol || 'SOL'}
                </div>
              </div>
              <button
                onClick={handleExecuteDca}
                disabled={
                  busy !== null ||
                  (!sandbox && (!signedIn || !verification || !solanaProvider)) ||
                  (!pending && batchUsd < 1)
                }
                className="rounded-lg px-4 py-2.5 text-xs font-semibold text-[#050507] disabled:opacity-35"
                style={{ backgroundColor: accent }}
              >
                {pending
                  ? 'Retry purchase verification'
                  : sandbox
                    ? 'Simulate purchase'
                    : !verification
                      ? 'Verification unavailable'
                      : signedIn && solanaProvider
                        ? 'Buy with wallet · mainnet'
                        : 'Sign-in required'}
              </button>
            </div>
            <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.07] bg-[#050507] font-mono text-xs">
              {(dcaData?.items || []).slice(0, 10).map((it: any) => (
                <div key={it.id} className="flex items-center justify-between px-4 py-2.5">
                  <span className="text-[#c4c9d2]">
                    +${Number(it.accrued_usd).toFixed(2)} ({it.source_type}) → {it.target_symbol}
                  </span>
                  <span className="text-[10px] uppercase text-[#737882]">{it.status}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
