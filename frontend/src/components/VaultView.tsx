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
  Wifi,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { apiRequest } from '../lib/api';
import { VibedTerminalClient } from '../lib/vibedTerminal';
import { signBase64SolanaTx } from '../lib/wallets';

interface VaultViewProps {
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
  const [subTab, setSubTab] = useState<VaultSubTab>('manage');
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const activeCard =
    cards.find((c) => c.vibed_card_id === selectedCardId) || cards[0] || null;

  const [cardType, setCardType] = useState<'online' | 'standard'>('online');
  const [label, setLabel] = useState('DenPay Virtual Card');
  const [phone, setPhone] = useState('+14155550199');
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
    setEditHarvestSplit(String(Math.round(Number(profile.harvest_split_to_card_pct ?? 0.35) * 100)));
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
          `/api/cards/${activeCard.vibed_card_id}/transactions`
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

  const handleExecuteDca = () =>
    runAction('dca', async () => {
      const usdAmt = Number(dcaData?.pending_total_usd ?? 0);
      if (usdAmt < 1) throw new Error('Minimum $1.00 required to execute DCA swap.');
      if (solanaWallet && solanaProvider) {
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
        await apiRequest('/api/vault/dca/execute', {
          method: 'POST',
          body: JSON.stringify({ signature: sub.signature, on_chain: true }),
        });
        setMsg(`On-chain Spend-to-DCA confirmed (${sub.signature}).`);
      } else {
        const res = await apiRequest<any>('/api/vault/dca/execute', {
          method: 'POST',
          body: JSON.stringify({ on_chain: false }),
        });
        setMsg(`Sandbox Spend-to-DCA settled ${res.executed_rows} entries.`);
      }
      await onRefreshAll();
    });

  const isPaused = Boolean(profile?.risk_state === 'circuit_open' || activeCard?.frozen);

  return (
    <div className="space-y-6">
      {err && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {err}
        </div>
      )}
      {msg && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
          <Check className="size-3.5 shrink-0" />
          <span>{msg}</span>
        </div>
      )}

      {/* TOP 2-COLUMN CARD & PROTECTION SECTION */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Virtual Card & Crash Shield */}
        <div className="surface-panel min-w-0 rounded-2xl p-5 sm:p-6 lg:col-span-6">
          <div className="flex items-center justify-between">
            <h1 className="text-base font-semibold text-white">Virtual Card &amp; Crash Shield</h1>
            <button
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
                  key={c.vibed_card_id}
                  onClick={() => {
                    setSelectedCardId(c.vibed_card_id);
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

          <div className="my-5 flex justify-center">
            <div
              className={`titanium-card w-full max-w-[360px] rounded-2xl border p-5 ${
                isPaused ? 'border-sky-400/40' : 'border-white/10'
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span
                    className="flex size-5 items-center justify-center rounded text-[10px] font-extrabold text-[#050507]"
                    style={{ backgroundColor: isPaused ? '#38bdf8' : accent }}
                  >
                    D
                  </span>
                  <span className="text-sm font-semibold text-white">DenPay</span>
                </div>
                <span className="rounded-full border border-white/15 px-2 py-0.5 font-mono text-[10px] text-[#d4d8e0]">
                  {isPaused ? 'AUTO-PAUSED' : activeCard ? 'ACTIVE' : 'NOT ISSUED'}
                </span>
              </div>

              <div className="mt-5 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="h-7 w-10 rounded bg-gradient-to-br from-slate-300 to-slate-500 opacity-85" />
                  <Wifi className="size-4 rotate-90 text-[#8e929b]" />
                </div>
                <div className="text-right font-mono">
                  <div className="text-[10px] text-[#737882]">BALANCE</div>
                  <div className="text-xl font-semibold text-white">
                    ${Number(activeCard?.balance_usd ?? 0).toFixed(2)}
                  </div>
                </div>
              </div>

              <div className="mt-6 font-mono text-xs tracking-[0.2em] text-[#d4d8e0]">
                {revealed?.number
                  ? revealed.number.replace(/(.{4})/g, '$1 ').trim()
                  : `•••• •••• •••• ${activeCard?.last4 || '4829'}`}
              </div>

              {revealed && (
                <div className="mt-3 flex justify-between rounded bg-black/50 px-2.5 py-1 font-mono text-[10px] text-emerald-300">
                  <span>EXP {revealed.expiry || '12/29'}</span>
                  <span>CVV {revealed.cvv || '***'}</span>
                  <span>30s ephemeral</span>
                </div>
              )}
            </div>
          </div>

          <p className="rounded-lg border border-white/[0.07] bg-[#050507] p-3 text-xs text-[#a1a6b0]">
            {isPaused
              ? `Protection engaged — virtual card paused to shield your $${Number(
                  profile?.principal_floor_usd ?? 1000
                ).toLocaleString()} principal.`
              : `Crash Shield armed — auto-pauses virtual card if drawdown exceeds ${Math.round(
                  Number(profile?.max_drawdown_pct ?? 0.15) * 100
                )}%.`}
          </p>

          <div className="mt-3 space-y-2">
            <button
              onClick={() =>
                runAction('recover', async () => {
                  const res = await apiRequest<any>('/api/vault/recover', { method: 'POST' });
                  setMsg(`Resumed ${res.unfrozen_vibed_cards?.length || 0} virtual card(s).`);
                  await onRefreshAll();
                })
              }
              disabled={busy !== null}
              className="w-full rounded-lg py-2.5 text-xs font-semibold text-[#050507]"
              style={{ backgroundColor: accent }}
            >
              Confirm Market Stabilized &amp; Resume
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
                      } paused).`
                    );
                    await onRefreshAll();
                  })
                }
                disabled={busy !== null}
                className="shrink-0 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-200"
              >
                Test {shockPct}% Crash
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
        </div>

        {/* Right: Quick Controls + Telegram */}
        <div className="min-w-0 space-y-5 lg:col-span-6">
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
                          `/api/cards/${activeCard.vibed_card_id}/reveal`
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
                      { method: 'POST' }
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
                      `/api/cards/${activeCard.vibed_card_id}/codes`
                    );
                    setOtpCodes(res.codes?.codes || []);
                    setMsg('Checked 3DS OTP codes.');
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

            <div className="mt-4 border-t border-white/[0.06] pt-4">
              <div className="text-[11px] font-medium text-[#8e929b]">
                Simulate sandbox purchase
              </div>
              <div className="mt-2 flex min-w-0 gap-2">
                <input
                  value={merchant}
                  onChange={(e) => setMerchant(e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-[#050507] px-2.5 py-1.5 text-xs text-white"
                />
                <input
                  type="number"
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
                          body: JSON.stringify({ amount_usd: parseFloat(spendAmt), merchant }),
                        }
                      );
                      setMsg(
                        res.blocked_by_circuit_breaker
                          ? `Declined $${spendAmt} — virtual card paused.`
                          : `Approved $${spendAmt} · +$${res.dca_accrual?.total_added_usd ?? '0.97'} auto-saved.`
                      );
                      await onRefreshAll();
                      await loadAux();
                    })
                  }
                  disabled={!activeCard || busy !== null}
                  className="shrink-0 rounded-lg bg-[#f5f5f7] px-3 py-1.5 text-xs font-semibold text-[#050507] disabled:opacity-35"
                >
                  Charge
                </button>
              </div>
            </div>
          </div>

          <div className="surface-panel rounded-2xl p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Send className="size-3.5 text-[#8e929b]" />
                Telegram (@{botUsername})
              </div>
              <span className="font-mono text-[10px] text-emerald-400">CONNECTED</span>
            </div>
            <p className="mt-1 text-xs text-[#8e929b]">
              Instant receipts, 3DS OTP codes, <code>/harvest</code>, and 60s self-destructing reveal.
            </p>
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
                {tgLink}
              </a>
            )}
          </div>
        </div>
      </div>

      {/* CLEAN SEGMENTED WORKSPACE */}
      <div className="surface-panel rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap gap-1 border-b border-white/[0.07] pb-4">
          {(
            [
              ['manage', 'Issue & Activity'],
              ['rules', 'Shield Rules'],
              ['orders', `Checkouts (${payments.length})`],
              ['dca', `Auto-DCA ($${Number(dcaData?.pending_total_usd ?? 0).toFixed(2)})`],
            ] as [VaultSubTab, string][]
          ).map(([k, lbl]) => (
            <button
              key={k}
              onClick={() => setSubTab(k)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                subTab === k ? 'bg-white/12 text-white' : 'text-[#737882] hover:text-white'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        {subTab === 'manage' && (
          <div className="mt-5 grid gap-6 lg:grid-cols-12">
            <div className="min-w-0 space-y-3 lg:col-span-5">
              <div className="text-xs font-semibold text-white">Issue new virtual card</div>
              <select
                value={cardType}
                onChange={(e) => setCardType(e.target.value as any)}
                className="w-full rounded-lg border border-white/[0.1] bg-[#050507] px-3 py-2 text-xs text-white"
              >
                <option value="online">Online Virtual Card ($10.05 · Instant)</option>
                <option value="standard">Apple / Google Pay Card ($20.10 · Phone E.164)</option>
              </select>
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                className="w-full rounded-lg border border-white/[0.1] bg-[#050507] px-3 py-2 text-xs text-white"
              />
              {cardType === 'standard' && (
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full rounded-lg border border-white/[0.1] bg-[#050507] px-3 py-2 font-mono text-xs text-white"
                />
              )}
              <input
                type="number"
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
                        first_topup_usd: parseFloat(firstTopup) || 25,
                      }),
                    });
                    setSelectedCardId(res.vibed_card_id);
                    setMsg(`Issued ${res.vibed_card_id} with $${firstTopup}.`);
                    await onRefreshAll();
                    await loadAux();
                  })
                }
                disabled={busy !== null}
                className="w-full rounded-lg py-2.5 text-xs font-semibold text-[#050507]"
                style={{ backgroundColor: accent }}
              >
                {busy === 'issue' ? 'Issuing...' : 'Issue & Load Virtual Card'}
              </button>
            </div>

            <div className="min-w-0 lg:col-span-7">
              <div className="text-xs font-semibold text-white">Card transactions</div>
              <div className="mt-3 divide-y divide-white/[0.06] rounded-xl border border-white/[0.07] bg-[#050507]">
                {cardTxs.length === 0 ? (
                  <div className="p-5 text-xs text-[#5c606a]">
                    Charge your virtual card above to see live ledger entries.
                  </div>
                ) : (
                  cardTxs.slice(0, 8).map((t: any, i: number) => (
                    <div key={t.id || i} className="flex items-center justify-between px-4 py-3 text-xs">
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
              <label className="text-[11px] text-[#8e929b]">Principal Floor (USD)</label>
              <input
                type="number"
                value={editFloor}
                onChange={(e) => setEditFloor(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#050507] px-3 py-2 font-mono text-xs text-white"
              />
            </div>
            <div>
              <label className="text-[11px] text-[#8e929b]">Max Drawdown Auto-Freeze (%)</label>
              <input
                type="number"
                value={editMaxDd}
                onChange={(e) => setEditMaxDd(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#050507] px-3 py-2 font-mono text-xs text-white"
              />
            </div>
            <div>
              <label className="text-[11px] text-[#8e929b]">Profit Split to Card (%)</label>
              <input
                type="number"
                value={editHarvestSplit}
                onChange={(e) => setEditHarvestSplit(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#050507] px-3 py-2 font-mono text-xs text-white"
              />
            </div>
            <div>
              <label className="text-[11px] text-[#8e929b]">Spend-to-DCA Cashback (%)</label>
              <input
                type="number"
                value={editCashback}
                onChange={(e) => setEditCashback(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#050507] px-3 py-2 font-mono text-xs text-white"
              />
            </div>
            <div>
              <label className="text-[11px] text-[#8e929b]">DCA Target Symbol</label>
              <input
                value={editDcaSymbol}
                onChange={(e) => setEditDcaSymbol(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#050507] px-3 py-2 font-mono text-xs text-white"
              />
            </div>
            <div>
              <label className="text-[11px] text-[#8e929b]">DCA Target Mint</label>
              <input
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
                Round-up to $1
              </label>
              <label className="flex items-center gap-2 text-xs text-[#c4c9d2]">
                <input
                  type="checkbox"
                  checked={editAutoFreeze}
                  onChange={(e) => setEditAutoFreeze(e.target.checked)}
                  className="accent-emerald-400"
                />
                Crash Shield auto-freeze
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
                    setMsg('Shield policy saved.');
                    await onRefreshAll();
                  })
                }
                disabled={busy !== null}
                className="rounded-lg bg-[#f5f5f7] px-4 py-2 text-xs font-semibold text-[#050507] sm:ml-auto"
              >
                Save Policy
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
                      {p.status === 'waiting' && (
                        <button
                          onClick={() =>
                            runAction(`pay_${p.id}`, async () => {
                              await apiRequest(`/api/sandbox/payments/${p.id}/pay`, {
                                method: 'POST',
                              });
                              setMsg(`Settled ${p.id}.`);
                              await onRefreshAll();
                              await loadAux();
                            })
                          }
                          className="rounded bg-[#f5f5f7] px-2.5 py-1 text-[11px] font-semibold text-[#050507]"
                        >
                          Sandbox Pay
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
            <div className="rounded-lg border border-white/[0.08] bg-[#050507] p-4 lg:col-span-4">
              <div className="font-mono text-[10px] uppercase text-[#737882]">
                Underpaid Protection Credit
              </div>
              <div className="mt-1 font-mono text-2xl font-semibold text-white">
                ${Number(credits.total_credit_usd ?? 0).toFixed(2)}
              </div>
              <p className="mt-1 text-[11px] text-[#737882]">
                Automatic recovery balance if any bridge delivery arrives underpaid.
              </p>
            </div>
          </div>
        )}

        {subTab === 'dca' && (
          <div className="mt-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-white/[0.08] bg-[#050507] p-4">
              <div>
                <div className="text-xs text-[#8e929b]">Queued for automatic Solana buy</div>
                <div className="mt-1 font-mono text-2xl font-semibold text-white">
                  ${Number(dcaData?.pending_total_usd ?? 0).toFixed(2)} →{' '}
                  {profile?.dca_target_symbol || 'SOL'}
                </div>
              </div>
              <button
                onClick={handleExecuteDca}
                disabled={busy !== null || !dcaData?.ready_to_execute}
                className="rounded-lg px-4 py-2.5 text-xs font-semibold text-[#050507] disabled:opacity-35"
                style={{ backgroundColor: accent }}
              >
                {solanaWallet ? 'Sign On-Chain Buy' : 'Execute Sandbox Buy'}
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
