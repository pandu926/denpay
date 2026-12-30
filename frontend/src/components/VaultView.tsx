import React, { useEffect, useState } from 'react';
import {
  AlertOctagon,
  CheckCircle2,
  CreditCard,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  Receipt,
  RefreshCw,
  Send,
  Settings2,
  Shield,
  ShoppingBag,
  Smartphone,
  Snowflake,
  Sparkles,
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

type VaultSubTab = 'card' | 'rules' | 'orders' | 'dca';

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
  const [subTab, setSubTab] = useState<VaultSubTab>('card');
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const activeCard =
    cards.find((c) => c.vibed_card_id === selectedCardId) || cards[0] || null;

  // Issue Form
  const [cardType, setCardType] = useState<'online' | 'standard'>('online');
  const [label, setLabel] = useState('DenPay Never-Sell Card');
  const [phone, setPhone] = useState('+14155550199');
  const [firstTopup, setFirstTopup] = useState('50');

  // Rules Editor State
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
  const [credits, setCredits] = useState<any>({ total_credit_usd: 0, entries: [] });

  const [merchant, setMerchant] = useState('STARBUCKS COFFEE');
  const [spendAmt, setSpendAmt] = useState('18.40');
  const [shockPct, setShockPct] = useState<number>(-25);
  const [tgLink, setTgLink] = useState<string | null>(null);

  const loadAuxData = async () => {
    try {
      const [p, cr] = await Promise.all([
        apiRequest<any>('/api/cards/payments'),
        apiRequest<any>('/api/cards/credits'),
      ]);
      setPayments(p.payments || []);
      setCredits(cr);
      if (activeCard?.vibed_card_id) {
        const txRes = await apiRequest<any>(
          `/api/cards/${activeCard.vibed_card_id}/transactions`
        ).catch(() => ({ transactions: { data: [] } }));
        setCardTxs(txRes.transactions?.data || []);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadAuxData();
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

  const handleSaveRules = () =>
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
      setMsg('Principal Shield & Spend-to-DCA policy saved to PostgreSQL!');
      await onRefreshAll();
    });

  const handleIssueCard = () =>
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
      setMsg(`Virtual card ${res.vibed_card_id} issued (${cardType}) & funded $${firstTopup}!`);
      await onRefreshAll();
      await loadAuxData();
    });

  const handleSandboxPayOrder = (payId: string) =>
    runAction(`pay_${payId}`, async () => {
      await apiRequest(`/api/sandbox/payments/${payId}/pay`, { method: 'POST' });
      setMsg(`Payment ${payId} settled in Sandbox! Virtual card updated.`);
      await onRefreshAll();
      await loadAuxData();
    });

  const handleExecuteDcaRealOrSandbox = () =>
    runAction('dca', async () => {
      const usdAmt = Number(dcaData?.pending_total_usd ?? 0);
      if (usdAmt < 1) throw new Error('Minimum $1.00 required to execute DCA swap.');

      // If Solana wallet connected, execute REAL on-chain swap via Vibed Terminal API!
      if (solanaWallet && solanaProvider) {
        const built = await terminalClient.buildTrade({
          wallet: solanaWallet,
          mint: profile?.dca_target_mint || 'So11111111111111111111111111111111111111112',
          side: 'buy',
          usd: Number(usdAmt.toFixed(2)),
        });
        const signed = await signBase64SolanaTx(solanaProvider, built.transaction);
        const submitted = await terminalClient.submitTrade({
          wallet: solanaWallet,
          mint: profile?.dca_target_mint || 'So11111111111111111111111111111111111111112',
          signed_transaction: signed,
          fingerprint: built.fingerprint,
        });
        await apiRequest('/api/vault/dca/execute', {
          method: 'POST',
          body: JSON.stringify({ signature: submitted.signature, on_chain: true }),
        });
        setMsg(`On-chain Spend-to-DCA buy executed on Solana! TX: ${submitted.signature}`);
      } else {
        const res = await apiRequest<any>('/api/vault/dca/execute', {
          method: 'POST',
          body: JSON.stringify({ on_chain: false }),
        });
        setMsg(`Sandbox Spend-to-DCA settled ${res.executed_rows} entries (ref: ${res.signature}).`);
      }
      await onRefreshAll();
    });

  const isCircuitOpen = profile?.risk_state === 'circuit_open' || activeCard?.frozen;

  return (
    <div className="space-y-5">
      {err && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {err}
        </div>
      )}
      {msg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
          <CheckCircle2 className="size-4 shrink-0" />
          <span>{msg}</span>
        </div>
      )}

      {/* TOP SHOWCASE: PIXEL-FAITHFUL TO MOCKUP #5 (VIRTUAL CARD & AUTONOMOUS CRASH SHIELD) */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left: Virtual Card & Autonomous Crash Shield Showcase */}
        <div className="obsidian-card rounded-3xl p-6 lg:col-span-6">
          <div className="flex items-center justify-between">
            <div>
              <div className="font-mono text-[10px] font-semibold uppercase tracking-widest text-slate-400">
                AUTONOMOUS PROTECTION
              </div>
              <h1 className="mt-1 flex items-center gap-2 text-lg font-bold text-white">
                <Shield className="size-5 text-emerald-400" />
                Virtual Card &amp; Autonomous Crash Shield
              </h1>
            </div>
            <button
              onClick={async () => {
                await onRefreshAll();
                await loadAuxData();
              }}
              className="rounded-lg border border-[#223041] p-2 text-slate-400 hover:text-white"
              title="Refresh"
            >
              <RefreshCw className="size-4" />
            </button>
          </div>

          {cards.length > 1 && (
            <div className="mt-4 flex gap-2 overflow-x-auto pb-1">
              {cards.map((c) => (
                <button
                  key={c.vibed_card_id}
                  onClick={() => {
                    setSelectedCardId(c.vibed_card_id);
                    setRevealed(null);
                    setWalletLink(null);
                  }}
                  className={`shrink-0 rounded-lg border px-3 py-1 font-mono text-[11px] ${
                    activeCard?.vibed_card_id === c.vibed_card_id
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                      : 'border-[#1d2734] bg-[#070a0f] text-slate-400'
                  }`}
                >
                  {c.label} · ${Number(c.balance_usd).toFixed(2)}
                </button>
              ))}
            </div>
          )}

          {/* 3D Matte Titanium Virtual Card */}
          <div className="my-6 flex justify-center">
            <div
              className={`titanium-card relative w-full max-w-[380px] rounded-2xl border p-6 transition ${
                isCircuitOpen ? 'border-sky-400/45' : 'border-white/12'
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="flex size-6 items-center justify-center rounded-md bg-white/10 text-xs font-black text-white">
                    D
                  </span>
                  <span className="text-base font-bold text-white">DenPay</span>
                </div>
                <span
                  className={`rounded-lg border px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-wider backdrop-blur-md ${
                    isCircuitOpen
                      ? 'border-emerald-300/40 bg-emerald-500/20 text-emerald-100'
                      : activeCard?.activation_pending
                      ? 'border-amber-400/40 bg-amber-500/20 text-amber-200'
                      : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  }`}
                >
                  {isCircuitOpen
                    ? 'AUTO-PAUSED'
                    : activeCard?.activation_pending
                    ? 'ACTIVATING'
                    : activeCard
                    ? 'SHIELD ACTIVE'
                    : 'READY TO ISSUE'}
                </span>
              </div>

              <div className="mt-5 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="h-8 w-11 rounded-md bg-gradient-to-br from-slate-300 to-slate-500 opacity-85" />
                  <Wifi className="size-4 rotate-90 text-slate-400" />
                </div>
                <div className="text-right font-mono">
                  <div className="text-[10px] text-slate-400">BALANCE</div>
                  <div className="text-xl font-bold text-white">
                    ${Number(activeCard?.balance_usd ?? 0).toFixed(2)}
                  </div>
                </div>
              </div>

              <div className="mt-6 font-mono text-sm tracking-[0.2em] text-slate-200">
                {revealed?.number
                  ? revealed.number.replace(/(.{4})/g, '$1 ').trim()
                  : `•••• •••• •••• ${activeCard?.last4 || '4829'}`}
              </div>

              {revealed && (
                <div className="mt-3 flex items-center justify-between rounded-lg bg-black/50 px-3 py-1.5 font-mono text-[11px] text-emerald-200">
                  <span>EXP {revealed.expiry || '12/29'}</span>
                  <span>CVV {revealed.cvv || '***'}</span>
                  <span className="text-[9px] text-slate-400">NO-STORE · 30s</span>
                </div>
              )}
            </div>
          </div>

          {/* Calm Alert Banner + Emerald Resume CTA (Exact Mockup #5) */}
          <div
            className={`rounded-xl border p-4 text-xs ${
              isCircuitOpen
                ? 'border-emerald-500/35 bg-emerald-500/8 text-slate-100'
                : 'border-[#1d2734] bg-[#080c12] text-slate-300'
            }`}
          >
            <div className="flex items-start gap-2.5">
              <span
                className={`mt-1 size-2 shrink-0 rounded-full ${
                  isCircuitOpen ? 'bg-emerald-400' : 'bg-emerald-500'
                }`}
              />
              <div>
                {isCircuitOpen ? (
                  <>
                    <b>Market shock detected</b> — DenPay paused your virtual card automatically to
                    protect your <b>${Number(profile?.principal_floor_usd ?? 1000).toLocaleString()}</b>{' '}
                    savings.
                  </>
                ) : (
                  <>
                    <b>Crash Shield Active</b> — Monitoring live Solana 1h OHLCV volatility. Will
                    auto-pause virtual cards if drawdown exceeds{' '}
                    <b>{Math.round(Number(profile?.max_drawdown_pct ?? 0.15) * 100)}%</b>.
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2.5">
            <button
              onClick={() =>
                runAction('recover', async () => {
                  const res = await apiRequest<any>('/api/vault/recover', { method: 'POST' });
                  setMsg(
                    `Market stabilized & resumed! Unfrozen ${res.unfrozen_vibed_cards?.length || 0} virtual card(s).`
                  );
                  await onRefreshAll();
                })
              }
              disabled={busy !== null}
              className="col-span-2 rounded-xl py-3 text-xs font-bold text-[#04110b] transition hover:opacity-90 disabled:opacity-50"
              style={{ backgroundColor: accent }}
            >
              Confirm Market Stabilized &amp; Resume
            </button>
            <button
              onClick={() =>
                runAction('crash', async () => {
                  const res = await apiRequest<any>('/api/vault/simulate-crash', {
                    method: 'POST',
                    body: JSON.stringify({
                      shock_pct: shockPct / 100,
                      scenario_name: `Crash Lab ${shockPct}%`,
                    }),
                  });
                  setMsg(
                    `Risk State: ${res.evaluation.new_state.toUpperCase()} · Frozen ${
                      res.frozen_vibed_cards?.length || 0
                    } virtual card(s).`
                  );
                  await onRefreshAll();
                })
              }
              disabled={busy !== null}
              className="flex items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/12 py-2.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/20"
            >
              <AlertOctagon className="size-3.5" />
              Test {shockPct}% Crash
            </button>
            <div className="flex items-center gap-2 rounded-xl border border-[#1d2734] bg-[#080c12] px-3">
              <input
                type="range"
                min={-50}
                max={-10}
                step={5}
                value={shockPct}
                onChange={(e) => setShockPct(Number(e.target.value))}
                className="w-full accent-rose-500"
              />
              <span className="font-mono text-xs font-bold text-rose-300">{shockPct}%</span>
            </div>
          </div>
        </div>

        {/* Right: Quick Controls + Telegram Command Center */}
        <div className="space-y-4 lg:col-span-6">
          <div className="obsidian-card rounded-3xl p-6">
            <h2 className="text-sm font-bold text-white">Virtual Card Controls</h2>
            <div className="mt-3 grid grid-cols-2 gap-2.5">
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
                className="flex items-center justify-center gap-1.5 rounded-xl border border-[#223041] bg-[#101620] py-2.5 text-xs font-semibold text-white hover:bg-[#172130] disabled:opacity-40"
              >
                {revealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                {revealed ? 'Hide Details' : 'Reveal Details'}
              </button>
              <button
                onClick={() =>
                  activeCard &&
                  runAction('freeze', async () => {
                    const act = activeCard.frozen ? 'unfreeze' : 'freeze';
                    await apiRequest(`/api/cards/${activeCard.vibed_card_id}/${act}`, {
                      method: 'POST',
                    });
                    setMsg(`Virtual card ${act === 'freeze' ? 'paused' : 'resumed'}.`);
                    await onRefreshAll();
                  })
                }
                disabled={!activeCard || busy !== null}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-[#223041] bg-[#101620] py-2.5 text-xs font-semibold text-white hover:bg-[#172130] disabled:opacity-40"
              >
                {activeCard?.frozen ? (
                  <>
                    <Unlock className="size-3.5 text-emerald-400" /> Resume Card
                  </>
                ) : (
                  <>
                    <Snowflake className="size-3.5 text-sky-400" /> Freeze Card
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
                className="flex items-center justify-center gap-1.5 rounded-xl border border-[#223041] bg-[#101620] py-2.5 text-xs font-semibold text-white hover:bg-[#172130] disabled:opacity-40"
              >
                <Smartphone className="size-3.5 text-emerald-400" /> Apple / Google Pay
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
                className="flex items-center justify-center gap-1.5 rounded-xl border border-[#223041] bg-[#101620] py-2.5 text-xs font-semibold text-white hover:bg-[#172130] disabled:opacity-40"
              >
                <KeyRound className="size-3.5 text-amber-400" /> 3DS OTP Codes
              </button>
            </div>

            {activeCard?.activation_pending && (
              <button
                onClick={() =>
                  runAction('act', async () => {
                    await apiRequest(`/api/sandbox/cards/${activeCard.vibed_card_id}/activate`, {
                      method: 'POST',
                    });
                    setMsg('Sandbox virtual card activated!');
                    await onRefreshAll();
                  })
                }
                className="mt-3 w-full rounded-xl bg-amber-400 py-2 text-xs font-bold text-[#140e02]"
              >
                ⚡ Instant Activate Virtual Card (Sandbox)
              </button>
            )}

            {walletLink?.wallet_link && (
              <div className="mt-3 flex items-center gap-3 rounded-xl border border-emerald-500/30 bg-[#07120d] p-3">
                <div className="rounded-lg bg-white p-1.5">
                  <QRCodeSVG value={walletLink.wallet_link} size={76} />
                </div>
                <div className="text-xs">
                  <div className="font-bold text-emerald-300">Scan to Add to Apple/Google Pay</div>
                  <a
                    href={walletLink.wallet_link}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 inline-block text-emerald-200 underline"
                  >
                    Open provisioning link ↗
                  </a>
                </div>
              </div>
            )}

            {otpCodes.length > 0 && (
              <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 font-mono text-xs text-amber-200">
                3DS OTP: {otpCodes.map((c, i) => `${c.code} (${c.kind})`).join(' · ')}
              </div>
            )}

            {/* Simulate Spend */}
            <div className="mt-4 rounded-xl border border-[#1a2432] bg-[#070a0f] p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                <ShoppingBag className="size-3.5 text-emerald-400" />
                Simulate Purchase (Triggers Spend-to-DCA or Circuit Block)
              </div>
              <div className="mt-2 flex gap-2">
                <input
                  value={merchant}
                  onChange={(e) => setMerchant(e.target.value)}
                  className="w-full rounded-lg border border-[#1f2937] bg-[#05070b] px-2.5 py-1.5 text-xs text-white"
                />
                <input
                  type="number"
                  value={spendAmt}
                  onChange={(e) => setSpendAmt(e.target.value)}
                  className="w-24 rounded-lg border border-[#1f2937] bg-[#05070b] px-2.5 py-1.5 font-mono text-xs text-white"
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
                          ? `DECLINED! $${spendAmt} at ${merchant} blocked by Crash Shield.`
                          : `Approved $${spendAmt} at ${merchant} · +$${
                              res.dca_accrual?.total_added_usd ?? '0.97'
                            } auto-saved!`
                      );
                      await onRefreshAll();
                      await loadAuxData();
                    })
                  }
                  disabled={!activeCard || busy !== null}
                  className="shrink-0 rounded-lg px-3.5 py-1.5 text-xs font-bold text-[#04110b] disabled:opacity-40"
                  style={{ backgroundColor: accent }}
                >
                  Charge
                </button>
              </div>
            </div>
          </div>

          {/* Telegram Companion Card */}
          <div className="obsidian-card rounded-3xl p-5">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-bold text-white">
                <Send className="size-4 text-sky-400" />
                Telegram Companion (@{botUsername})
              </h3>
              <span className="font-mono text-[10px] text-emerald-400">WEBHOOK LIVE</span>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Commands: <code className="text-slate-200">/vault</code> ·{' '}
              <code className="text-slate-200">/card</code> (60s auto-delete reveal) ·{' '}
              <code className="text-slate-200">/harvest</code> ·{' '}
              <code className="text-slate-200">/codes</code> ·{' '}
              <code className="text-slate-200">/crash</code>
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
                className="rounded-xl border border-sky-500/40 bg-sky-500/15 px-3.5 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-500/25"
              >
                Generate Signed Link Token
              </button>
              <a
                href={`https://t.me/${botUsername}`}
                target="_blank"
                rel="noreferrer"
                className="rounded-xl border border-[#223041] bg-[#101620] px-3.5 py-2 text-xs font-semibold text-slate-200 hover:text-white"
              >
                Open @{botUsername} ↗
              </a>
            </div>
            {tgLink && (
              <a
                href={tgLink}
                target="_blank"
                rel="noreferrer"
                className="mt-2.5 block truncate rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5 font-mono text-[11px] text-emerald-200 underline"
              >
                {tgLink}
              </a>
            )}
          </div>
        </div>
      </div>

      {/* BOTTOM PRO MANAGEMENT TABS (Clean Progressive Disclosure) */}
      <div className="obsidian-card rounded-3xl p-6">
        <div className="flex flex-wrap gap-2 border-b border-[#18212d] pb-4">
          {(
            [
              ['card', 'Issue Card & Transactions', <CreditCard className="size-3.5" />],
              ['rules', 'Principal Shield Rules', <Settings2 className="size-3.5" />],
              ['orders', `Checkouts & Recovery (${payments.length})`, <Receipt className="size-3.5" />],
              ['dca', `Spend-to-DCA ($${Number(dcaData?.pending_total_usd ?? 0).toFixed(2)})`, <Sparkles className="size-3.5" />],
            ] as [VaultSubTab, string, React.ReactNode][]
          ).map(([k, lbl, ic]) => (
            <button
              key={k}
              onClick={() => setSubTab(k)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                subTab === k
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-[#0a0e14] text-slate-400 hover:text-white'
              }`}
            >
              {ic}
              {lbl}
            </button>
          ))}
        </div>

        {/* SUB-TAB 1: ISSUE NEW VIRTUAL CARD + LIVE CARD TRANSACTIONS */}
        {subTab === 'card' && (
          <div className="mt-5 grid gap-6 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-5">
              <h3 className="flex items-center gap-1.5 text-sm font-bold text-white">
                <Plus className="size-4 text-emerald-400" /> Issue New Virtual Card
              </h3>
              <select
                value={cardType}
                onChange={(e) => setCardType(e.target.value as any)}
                className="w-full rounded-xl border border-[#1f2937] bg-[#070a0f] px-3 py-2.5 text-xs text-white"
              >
                <option value="online">Online Virtual Card ($10.05 · Instant · No phone)</option>
                <option value="standard">Standard Apple/Google Pay ($20.10 · E.164 phone)</option>
              </select>
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Card label"
                className="w-full rounded-xl border border-[#1f2937] bg-[#070a0f] px-3 py-2.5 text-xs text-white"
              />
              {cardType === 'standard' && (
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+14155550199"
                  className="w-full rounded-xl border border-[#1f2937] bg-[#070a0f] px-3 py-2.5 font-mono text-xs text-white"
                />
              )}
              <input
                type="number"
                value={firstTopup}
                onChange={(e) => setFirstTopup(e.target.value)}
                placeholder="Initial top-up USD"
                className="w-full rounded-xl border border-[#1f2937] bg-[#070a0f] px-3 py-2.5 font-mono text-xs text-white"
              />
              <button
                onClick={handleIssueCard}
                disabled={busy !== null}
                className="w-full rounded-xl py-2.5 text-xs font-bold text-[#04110b]"
                style={{ backgroundColor: accent }}
              >
                {busy === 'issue' ? 'Issuing...' : 'Issue & Load Virtual Card'}
              </button>
            </div>

            <div className="lg:col-span-7">
              <h3 className="text-sm font-bold text-white">Recent Card Activity</h3>
              <div className="mt-3 space-y-2">
                {cardTxs.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#1f2a38] p-6 text-center text-xs text-slate-500">
                    No card transactions yet. Use "Simulate Purchase" above to test real-time
                    activity &amp; Spend-to-DCA round-ups.
                  </div>
                ) : (
                  cardTxs.slice(0, 10).map((t: any, i: number) => (
                    <div
                      key={t.id || i}
                      className="flex items-center justify-between rounded-xl border border-[#192330] bg-[#070a0f] px-4 py-2.5 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-white">
                          {t.description || t.merchant || 'Merchant'}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {t.status} {t.decline_reason ? `· ${t.decline_reason}` : ''}
                        </div>
                      </div>
                      <div
                        className={`font-mono font-bold ${
                          t.status === 'declined' ? 'text-rose-400' : 'text-white'
                        }`}
                      >
                        ${Math.abs(Number(t.amount_usd || 0)).toFixed(2)}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* SUB-TAB 2: PRINCIPAL SHIELD RULES EDITOR */}
        {subTab === 'rules' && (
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="text-xs text-slate-400">Locked Principal Floor (USD)</label>
              <input
                type="number"
                value={editFloor}
                onChange={(e) => setEditFloor(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#1f2937] bg-[#070a0f] px-3 py-2 font-mono text-sm text-white"
              />
            </div>
            <div>
              <label className="text-xs text-slate-400">Max Drawdown Before Auto-Freeze (%)</label>
              <input
                type="number"
                value={editMaxDd}
                onChange={(e) => setEditMaxDd(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#1f2937] bg-[#070a0f] px-3 py-2 font-mono text-sm text-white"
              />
            </div>
            <div>
              <label className="text-xs text-slate-400">Alpha Harvest Split to Virtual Card (%)</label>
              <input
                type="number"
                value={editHarvestSplit}
                onChange={(e) => setEditHarvestSplit(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#1f2937] bg-[#070a0f] px-3 py-2 font-mono text-sm text-white"
              />
            </div>
            <div>
              <label className="text-xs text-slate-400">Spend-to-DCA Cashback (%)</label>
              <input
                type="number"
                value={editCashback}
                onChange={(e) => setEditCashback(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#1f2937] bg-[#070a0f] px-3 py-2 font-mono text-sm text-white"
              />
            </div>
            <div>
              <label className="text-xs text-slate-400">Spend-to-DCA Target Symbol</label>
              <input
                value={editDcaSymbol}
                onChange={(e) => setEditDcaSymbol(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#1f2937] bg-[#070a0f] px-3 py-2 font-mono text-sm text-white"
              />
            </div>
            <div>
              <label className="text-xs text-slate-400">Spend-to-DCA Target Solana Mint</label>
              <input
                value={editDcaMint}
                onChange={(e) => setEditDcaMint(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#1f2937] bg-[#070a0f] px-3 py-2 font-mono text-xs text-white"
              />
            </div>
            <div className="flex items-center gap-6 sm:col-span-2 lg:col-span-3">
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={editRoundup}
                  onChange={(e) => setEditRoundup(e.target.checked)}
                  className="size-4 accent-emerald-400"
                />
                Enable $1 Round-Up Spend-to-DCA
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={editAutoFreeze}
                  onChange={(e) => setEditAutoFreeze(e.target.checked)}
                  className="size-4 accent-emerald-400"
                />
                Autonomous Crash Shield Auto-Freeze
              </label>
              <button
                onClick={handleSaveRules}
                disabled={busy !== null}
                className="ml-auto rounded-xl px-5 py-2.5 text-xs font-bold text-[#04110b]"
                style={{ backgroundColor: accent }}
              >
                {busy === 'rules' ? 'Saving...' : 'Save Principal Shield Policy'}
              </button>
            </div>
          </div>
        )}

        {/* SUB-TAB 3: PENDING CHECKOUTS & UNDERPAID CREDIT RECOVERY */}
        {subTab === 'orders' && (
          <div className="mt-5 grid gap-6 lg:grid-cols-12">
            <div className="lg:col-span-8">
              <h3 className="text-sm font-bold text-white">Solana Pay &amp; Harvest Checkouts</h3>
              <div className="mt-3 space-y-2">
                {payments.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#1f2a38] p-6 text-center text-xs text-slate-500">
                    No payment checkouts created yet. Trigger an Alpha Harvest from Trade or a
                    Direct-to-Card Ramp from Add Money.
                  </div>
                ) : (
                  payments.map((p) => (
                    <div
                      key={p.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#192330] bg-[#070a0f] px-4 py-3 font-mono text-xs"
                    >
                      <div>
                        <div className="font-bold text-white">
                          {p.purpose.toUpperCase()} · ${Number(p.amount_usd).toFixed(2)} (Pay{' '}
                          {Number(p.pay_amount).toFixed(2)} USDC)
                        </div>
                        <div className="text-[10px] text-slate-400">ID: {p.id}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] uppercase text-emerald-300">
                          {p.status}
                        </span>
                        {p.status === 'waiting' && (
                          <button
                            onClick={() => handleSandboxPayOrder(p.id)}
                            disabled={busy !== null}
                            className="rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-bold text-[#04110b]"
                          >
                            ⚡ Sandbox Pay
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-2xl border border-[#192330] bg-[#070a0f] p-4 lg:col-span-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                Underpaid Credit Protection Ledger
              </h3>
              <div className="mt-2 font-mono text-2xl font-bold text-white">
                ${Number(credits.total_credit_usd ?? 0).toFixed(2)}
              </div>
              <p className="mt-1 text-[11px] text-slate-400">
                If a cross-chain bridge delivers slightly under <code>pay_amount</code> and Vibed
                marks <code>payment.underpaid</code>, funds are automatically credited here so zero
                cents are ever lost.
              </p>
            </div>
          </div>
        )}

        {/* SUB-TAB 4: SPEND-TO-DCA REVERSE FLYWHEEL (REAL ON-CHAIN SWAP) */}
        {subTab === 'dca' && (
          <div className="mt-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-4">
              <div>
                <div className="text-xs font-semibold text-emerald-300">
                  Accumulated Round-Up &amp; Cashback Balance
                </div>
                <div className="mt-1 font-mono text-2xl font-bold text-white">
                  ${Number(dcaData?.pending_total_usd ?? 0).toFixed(2)} →{' '}
                  {profile?.dca_target_symbol || 'SOL'}
                </div>
                <div className="text-[11px] text-slate-400">
                  {solanaWallet
                    ? 'Connected Solana wallet will sign a real non-custodial swap via Vibed Terminal API!'
                    : 'Connect Phantom/Solflare for real mainnet swap, or execute in Sandbox mode.'}
                </div>
              </div>
              <button
                onClick={handleExecuteDcaRealOrSandbox}
                disabled={busy !== null || !dcaData?.ready_to_execute}
                className="rounded-xl px-5 py-3 text-xs font-bold text-[#04110b] disabled:opacity-40"
                style={{ backgroundColor: accent }}
              >
                {busy === 'dca'
                  ? 'Executing Swap...'
                  : solanaWallet
                  ? `Sign Real Solana Buy ($${Number(dcaData?.pending_total_usd ?? 0).toFixed(2)})`
                  : `Execute Sandbox DCA ($${Number(dcaData?.pending_total_usd ?? 0).toFixed(2)})`}
              </button>
            </div>

            <div className="space-y-2 font-mono text-xs">
              {(dcaData?.items || []).slice(0, 12).map((item: any) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between rounded-xl border border-[#192330] bg-[#070a0f] px-4 py-2.5"
                >
                  <span className="text-slate-300">
                    +${Number(item.accrued_usd).toFixed(2)} ({item.source_type}) →{' '}
                    <b className="text-white">{item.target_symbol}</b>
                  </span>
                  <span
                    className={`rounded px-2 py-0.5 text-[10px] uppercase ${
                      item.status === 'executed'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {item.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
