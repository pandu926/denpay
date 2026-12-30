import React, { useState } from 'react';
import {
  AlertOctagon,
  CheckCircle2,
  CreditCard,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Send,
  Shield,
  ShoppingBag,
  Smartphone,
  Snowflake,
  Sparkles,
  Unlock,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { apiRequest } from '../lib/api';

interface VaultViewProps {
  accent: string;
  vaultData: any;
  cards: any[];
  dcaData: any;
  botUsername: string;
  onRefreshAll: () => Promise<void>;
}

export const VaultView: React.FC<VaultViewProps> = ({
  accent,
  vaultData,
  cards,
  dcaData,
  botUsername,
  onRefreshAll,
}) => {
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const activeCard =
    cards.find((c) => c.vibed_card_id === selectedCardId) || cards[0] || null;

  const [cardType, setCardType] = useState<'online' | 'standard'>('online');
  const [label, setLabel] = useState('DenPay Never-Sell Card');
  const [phone, setPhone] = useState('+14155550199');
  const [firstTopup, setFirstTopup] = useState('50');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Ephemeral Reveal & Wallet Link
  const [revealed, setRevealed] = useState<any>(null);
  const [walletLink, setWalletLink] = useState<any>(null);
  const [otpCodes, setOtpCodes] = useState<any[]>([]);

  // Spend Simulator
  const [merchant, setMerchant] = useState('STARBUCKS COFFEE');
  const [spendAmt, setSpendAmt] = useState('18.40');

  // Crash Stress Tester
  const [shockPct, setShockPct] = useState<number>(-25);

  // Telegram Link
  const [tgLink, setTgLink] = useState<string | null>(null);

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
      setMsg(
        `Virtual card ${res.vibed_card_id} issued (${cardType}) and loaded with $${firstTopup}!`
      );
      await onRefreshAll();
    });

  const handleActivate = () => {
    if (!activeCard) return;
    return runAction('activate', async () => {
      await apiRequest(`/api/sandbox/cards/${activeCard.vibed_card_id}/activate`, {
        method: 'POST',
      });
      setMsg(`Sandbox virtual card ${activeCard.vibed_card_id} activated!`);
      await onRefreshAll();
    });
  };

  const handleReveal = () => {
    if (!activeCard) return;
    return runAction('reveal', async () => {
      const res = await apiRequest<any>(`/api/cards/${activeCard.vibed_card_id}/reveal`);
      setRevealed(res.card);
      setTimeout(() => setRevealed(null), 30000);
    });
  };

  const handleWalletLink = () => {
    if (!activeCard) return;
    return runAction('wallet', async () => {
      const res = await apiRequest<any>(
        `/api/cards/${activeCard.vibed_card_id}/wallet-code`,
        { method: 'POST' }
      );
      setWalletLink(res.wallet);
    });
  };

  const handleFetchCodes = () => {
    if (!activeCard) return;
    return runAction('codes', async () => {
      const res = await apiRequest<any>(`/api/cards/${activeCard.vibed_card_id}/codes`);
      setOtpCodes(res.codes?.codes || []);
      setMsg('Checked 3-D Secure OTP inbox.');
    });
  };

  const handleToggleFreeze = () => {
    if (!activeCard) return;
    const action = activeCard.frozen ? 'unfreeze' : 'freeze';
    return runAction('freeze', async () => {
      await apiRequest(`/api/cards/${activeCard.vibed_card_id}/${action}`, {
        method: 'POST',
      });
      setMsg(`Virtual card ${action === 'freeze' ? 'frozen' : 'unfrozen'}.`);
      await onRefreshAll();
    });
  };

  const handleSimulateSpend = () => {
    if (!activeCard) return;
    return runAction('spend', async () => {
      const res = await apiRequest<any>(
        `/api/sandbox/cards/${activeCard.vibed_card_id}/spend`,
        {
          method: 'POST',
          body: JSON.stringify({
            amount_usd: parseFloat(spendAmt),
            merchant,
          }),
        }
      );
      if (res.blocked_by_circuit_breaker) {
        setMsg(
          `BLOCKED! $${spendAmt} at ${merchant} was DECLINED because the virtual card is frozen by DenPay's Circuit Breaker.`
        );
      } else {
        const added = res.dca_accrual?.total_added_usd ?? '0.00';
        setMsg(
          `Approved $${spendAmt} at ${merchant}! Spend-to-DCA accrued +$${added} toward ${
            vaultData?.profile?.dca_target_symbol || 'SOL'
          }.`
        );
      }
      await onRefreshAll();
    });
  };

  const handleSimulateShock = (overridePct?: number, name?: string) =>
    runAction('shock', async () => {
      const pct = overridePct !== undefined ? overridePct : shockPct;
      const res = await apiRequest<any>('/api/vault/simulate-crash', {
        method: 'POST',
        body: JSON.stringify({
          shock_pct: pct / 100,
          scenario_name: name || `Stress test ${pct}%`,
        }),
      });
      const ev = res.evaluation;
      setMsg(
        `Risk State: ${ev.new_state.toUpperCase()} · Health ${ev.health_score}/100 · ${ev.reason} (Auto-frozen cards: ${
          res.frozen_vibed_cards?.length || 0
        })`
      );
      await onRefreshAll();
    });

  const handleRecover = () =>
    runAction('recover', async () => {
      const res = await apiRequest<any>('/api/vault/recover', { method: 'POST' });
      setMsg(
        `Circuit closed & restored! Unfrozen virtual cards: ${
          res.unfrozen_vibed_cards?.length || 0
        }.`
      );
      await onRefreshAll();
    });

  const handleExecuteDca = () =>
    runAction('dca', async () => {
      const res = await apiRequest<any>('/api/vault/dca/execute', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setMsg(`Spend-to-DCA settled ${res.executed_rows} entries (ref: ${res.signature}).`);
      await onRefreshAll();
    });

  const handleGetTgLink = () =>
    runAction('tg', async () => {
      const res = await apiRequest<any>('/api/telegram/link-token', { method: 'POST' });
      setTgLink(res.deep_link);
    });

  const profile = vaultData?.profile;
  const shield = vaultData?.shield;

  return (
    <div className="space-y-4">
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

      <div className="grid gap-4 lg:grid-cols-12">
        {/* LEFT: 3D Virtual Card + Controls + Issue Form */}
        <div className="space-y-4 lg:col-span-7">
          {/* Active Virtual Card Display */}
          <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-bold text-white">
                <CreditCard className="size-4" style={{ color: accent }} />
                Virtual Card Vault ({cards.length})
              </h2>
              <button
                onClick={onRefreshAll}
                className="inline-flex items-center gap-1 rounded-lg border border-[#223041] px-2.5 py-1 text-xs text-slate-300 hover:text-white"
              >
                <RefreshCw className="size-3" /> Sync
              </button>
            </div>

            {cards.length > 1 && (
              <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                {cards.map((c) => (
                  <button
                    key={c.vibed_card_id}
                    onClick={() => {
                      setSelectedCardId(c.vibed_card_id);
                      setRevealed(null);
                      setWalletLink(null);
                    }}
                    className={`shrink-0 rounded-lg border px-3 py-1.5 font-mono text-xs ${
                      activeCard?.vibed_card_id === c.vibed_card_id
                        ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-200'
                        : 'border-[#1d2734] bg-[#070a10] text-slate-400'
                    }`}
                  >
                    {c.label} · ${Number(c.balance_usd).toFixed(2)}
                  </button>
                ))}
              </div>
            )}

            {activeCard ? (
              <div className="mt-4 grid gap-4 md:grid-cols-12">
                {/* Realistic Obsidian Virtual Card */}
                <div className="md:col-span-6">
                  <div
                    className={`relative overflow-hidden rounded-2xl border p-5 shadow-2xl transition ${
                      activeCard.frozen
                        ? 'border-sky-400/50 bg-gradient-to-br from-[#0a1624] via-[#0d1e32] to-[#07101a]'
                        : 'border-emerald-500/35 bg-gradient-to-br from-[#0e1815] via-[#0a1017] to-[#05080c]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-extrabold tracking-tight text-white">
                        DenPay<span style={{ color: accent }}>.</span>
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                          activeCard.frozen
                            ? 'bg-sky-500/20 text-sky-300'
                            : activeCard.activation_pending
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-emerald-500/20 text-emerald-300'
                        }`}
                      >
                        {activeCard.frozen
                          ? activeCard.frozen_by_risk_engine
                            ? 'CIRCUIT FROZEN'
                            : 'FROZEN'
                          : activeCard.activation_pending
                          ? 'ACTIVATING'
                          : 'ACTIVE'}
                      </span>
                    </div>

                    <div className="mt-6 font-mono text-xs text-slate-400">VIRTUAL CARD BALANCE</div>
                    <div className="font-mono text-2xl font-bold text-white">
                      ${Number(activeCard.balance_usd).toFixed(2)}
                    </div>

                    <div className="mt-6 flex items-end justify-between font-mono">
                      <div>
                        <div className="text-[10px] text-slate-400">CARD NUMBER</div>
                        <div className="text-sm tracking-widest text-slate-100">
                          {revealed?.number
                            ? revealed.number.replace(/(.{4})/g, '$1 ').trim()
                            : `•••• •••• •••• ${activeCard.last4 || '4242'}`}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[10px] text-slate-400">TYPE</div>
                        <div className="text-xs uppercase text-emerald-300">
                          {activeCard.card_type}
                        </div>
                      </div>
                    </div>

                    {revealed && (
                      <div className="mt-3 flex items-center justify-between rounded-lg bg-black/40 px-3 py-1.5 font-mono text-[11px] text-emerald-200">
                        <span>EXP {revealed.expiry || '12/29'}</span>
                        <span>CVV {revealed.cvv || '***'}</span>
                        <span className="text-[9px] text-slate-400">AUTO-HIDES 30s</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Card Action Controls */}
                <div className="flex flex-col justify-between gap-2 md:col-span-6">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={revealed ? () => setRevealed(null) : handleReveal}
                      disabled={busy !== null}
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-[#223041] bg-[#111822] py-2.5 text-xs font-semibold text-white hover:bg-[#172231]"
                    >
                      {revealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                      {revealed ? 'Hide Details' : 'Reveal Details'}
                    </button>
                    <button
                      onClick={handleToggleFreeze}
                      disabled={busy !== null}
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-[#223041] bg-[#111822] py-2.5 text-xs font-semibold text-white hover:bg-[#172231]"
                    >
                      {activeCard.frozen ? (
                        <>
                          <Unlock className="size-3.5 text-emerald-400" /> Unfreeze
                        </>
                      ) : (
                        <>
                          <Snowflake className="size-3.5 text-sky-400" /> Freeze
                        </>
                      )}
                    </button>
                    <button
                      onClick={handleWalletLink}
                      disabled={busy !== null || activeCard.card_type === 'online'}
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-[#223041] bg-[#111822] py-2.5 text-xs font-semibold text-white hover:bg-[#172231] disabled:opacity-40"
                    >
                      <Smartphone className="size-3.5 text-emerald-400" />
                      Apple / Google Pay
                    </button>
                    <button
                      onClick={handleFetchCodes}
                      disabled={busy !== null}
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-[#223041] bg-[#111822] py-2.5 text-xs font-semibold text-white hover:bg-[#172231]"
                    >
                      <KeyRound className="size-3.5 text-amber-400" />
                      3DS OTP Codes
                    </button>
                  </div>

                  {activeCard.activation_pending && (
                    <button
                      onClick={handleActivate}
                      disabled={busy !== null}
                      className="w-full rounded-xl bg-amber-400 py-2 text-xs font-bold text-[#140e02] hover:bg-amber-300"
                    >
                      ⚡ Instant Activate Card (Sandbox)
                    </button>
                  )}

                  {/* Simulate Real Spend + Spend-to-DCA */}
                  <div className="rounded-xl border border-[#1d2734] bg-[#080c12] p-3">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
                      <ShoppingBag className="size-3.5 text-emerald-400" />
                      Simulate Virtual Card Purchase (Sandbox)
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
                        onClick={handleSimulateSpend}
                        disabled={busy !== null}
                        className="shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold text-[#04110b]"
                        style={{ backgroundColor: accent }}
                      >
                        Charge
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-4 rounded-xl border border-dashed border-[#223041] p-6 text-center text-xs text-slate-400">
                No virtual cards issued in this session yet. Issue your first DenPay virtual card
                below in 1 click!
              </div>
            )}

            {/* Apple Pay / Google Pay QR or 3DS Codes */}
            {walletLink && (
              <div className="mt-4 flex items-center gap-4 rounded-xl border border-emerald-500/30 bg-[#07120d] p-4">
                {walletLink.wallet_link ? (
                  <>
                    <div className="rounded-lg bg-white p-2">
                      <QRCodeSVG value={walletLink.wallet_link} size={90} />
                    </div>
                    <div className="text-xs">
                      <div className="font-bold text-emerald-300">
                        Scan on Phone to Add to Apple Pay / Google Pay
                      </div>
                      <p className="mt-1 text-slate-400">
                        Personal, short-lived provisioning link (never stored).
                      </p>
                      <a
                        href={walletLink.wallet_link}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-2 inline-block rounded-lg bg-emerald-500 px-3 py-1 font-semibold text-[#04110b]"
                      >
                        Open Wallet Link
                      </a>
                    </div>
                  </>
                ) : (
                  <div className="text-xs text-slate-300">
                    Manual provisioning mode: reveal card number, expiry, and CVV to add in Apple
                    Wallet or Google Wallet.
                  </div>
                )}
              </div>
            )}

            {otpCodes.length > 0 && (
              <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 font-mono text-xs text-amber-200">
                Latest 3DS Codes:{' '}
                {otpCodes.map((c, i) => (
                  <span key={i} className="mr-3 font-bold">
                    {c.code} ({c.kind})
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Issue New Virtual Card Form */}
          <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-5">
            <h3 className="flex items-center gap-2 text-sm font-bold text-white">
              <Plus className="size-4" style={{ color: accent }} />
              Issue New Vibed Virtual Card
            </h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <label className="text-[11px] text-slate-400">Virtual Card Type</label>
                <select
                  value={cardType}
                  onChange={(e) => setCardType(e.target.value as any)}
                  className="mt-1 w-full rounded-xl border border-[#1f2937] bg-[#06090e] px-3 py-2 text-xs text-white"
                >
                  <option value="online">Online Virtual Card ($10.05 · Instant · No phone)</option>
                  <option value="standard">Standard Apple/Google Pay ($20.10 · E.164 phone)</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] text-slate-400">Card Label</label>
                <input
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[#1f2937] bg-[#06090e] px-3 py-2 text-xs text-white"
                />
              </div>
              {cardType === 'standard' && (
                <div>
                  <label className="text-[11px] text-slate-400">
                    Cardholder Phone (E.164 Pre-Validated)
                  </label>
                  <input
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+14155550199"
                    className="mt-1 w-full rounded-xl border border-[#1f2937] bg-[#06090e] px-3 py-2 font-mono text-xs text-white"
                  />
                </div>
              )}
              <div>
                <label className="text-[11px] text-slate-400">Initial Load (USD)</label>
                <input
                  type="number"
                  value={firstTopup}
                  onChange={(e) => setFirstTopup(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[#1f2937] bg-[#06090e] px-3 py-2 font-mono text-xs text-white"
                />
              </div>
            </div>
            <button
              onClick={handleIssueCard}
              disabled={busy !== null}
              className="mt-4 w-full rounded-xl py-2.5 text-xs font-bold text-[#04110b] transition hover:opacity-90 disabled:opacity-50"
              style={{ backgroundColor: accent }}
            >
              {busy === 'issue' ? 'Issuing Virtual Card...' : 'Issue & Load Virtual Card'}
            </button>
          </div>
        </div>

        {/* RIGHT: Circuit Breaker Risk Lab + Spend-to-DCA + Telegram Bot */}
        <div className="space-y-4 lg:col-span-5">
          {/* Autonomous Circuit Breaker Stress Tester */}
          <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-5">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-bold text-white">
                <Shield className="size-4 text-emerald-400" />
                Principal Shield &amp; Crash Circuit Breaker
              </h3>
              <span
                className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                  profile?.risk_state === 'circuit_open'
                    ? 'bg-rose-500/20 text-rose-300'
                    : profile?.risk_state === 'caution'
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-emerald-500/20 text-emerald-300'
                }`}
              >
                {profile?.risk_state || 'healthy'}
              </span>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2.5 font-mono text-xs">
              <div className="rounded-xl border border-[#192330] bg-[#070a10] p-3">
                <div className="text-[10px] text-slate-500">LOCKED PRINCIPAL FLOOR</div>
                <div className="mt-0.5 flex items-center gap-1 font-bold text-white">
                  <Lock className="size-3 text-emerald-400" />$
                  {Number(profile?.principal_floor_usd ?? 1000).toFixed(2)}
                </div>
              </div>
              <div className="rounded-xl border border-[#192330] bg-[#070a10] p-3">
                <div className="text-[10px] text-slate-500">SAFE-SPEND CEILING</div>
                <div className="mt-0.5 font-bold text-emerald-300">
                  ${Number(shield?.safe_spend_ceiling_usd ?? 0).toFixed(2)}
                </div>
              </div>
            </div>

            <div className="mt-4">
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Market Shock Simulator</span>
                <span
                  className={`font-mono font-bold ${
                    shockPct < 0 ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {shockPct > 0 ? '+' : ''}
                  {shockPct}%
                </span>
              </div>
              <input
                type="range"
                min={-50}
                max={40}
                step={5}
                value={shockPct}
                onChange={(e) => setShockPct(Number(e.target.value))}
                className="mt-2 w-full accent-rose-500"
              />
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button
                  onClick={() => handleSimulateShock(-25, 'SOL -25% Flash Crash')}
                  disabled={busy !== null}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 py-2 text-xs font-bold text-rose-200 hover:bg-rose-500/25"
                >
                  <AlertOctagon className="size-3.5" />
                  SOL -25% Auto-Freeze
                </button>
                <button
                  onClick={handleRecover}
                  disabled={busy !== null}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 py-2 text-xs font-bold text-emerald-200 hover:bg-emerald-500/25"
                >
                  <Unlock className="size-3.5" />
                  Recover &amp; Unfreeze
                </button>
              </div>
              <button
                onClick={() => handleSimulateShock()}
                disabled={busy !== null}
                className="mt-2 w-full rounded-xl border border-[#223041] bg-[#111822] py-2 text-xs font-semibold text-slate-200 hover:text-white"
              >
                Run Custom {shockPct > 0 ? `+${shockPct}%` : `${shockPct}%`} Stress Test
              </button>
            </div>
          </div>

          {/* Spend-to-DCA Reverse Flywheel */}
          <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-5">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-bold text-white">
                <Sparkles className="size-4 text-emerald-400" />
                Spend-to-DCA Reverse Flywheel
              </h3>
              <span className="font-mono text-xs font-bold text-emerald-300">
                ${Number(dcaData?.pending_total_usd ?? 0).toFixed(2)} queued
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Every approved virtual card purchase rounds up + adds 2% cashback into{' '}
              <b>{profile?.dca_target_symbol || 'SOL'}</b>. Executes at $1.00+ minimum.
            </p>
            <button
              onClick={handleExecuteDca}
              disabled={busy !== null || !dcaData?.ready_to_execute}
              className="mt-3 w-full rounded-xl py-2 text-xs font-bold text-[#04110b] disabled:opacity-40"
              style={{ backgroundColor: accent }}
            >
              {dcaData?.ready_to_execute
                ? `Execute $${Number(dcaData.pending_total_usd).toFixed(2)} DCA Buy → ${
                    profile?.dca_target_symbol || 'SOL'
                  }`
                : 'Spend on Virtual Card to Accrue >= $1.00'}
            </button>
          </div>

          {/* Telegram Command Center Bot */}
          <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-5">
            <h3 className="flex items-center gap-2 text-sm font-bold text-white">
              <Send className="size-4 text-sky-400" />
              Telegram Command Center (@{botUsername})
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Receive instant virtual card receipts, 3DS OTP codes, and 1-tap Circuit Breaker
              unfreeze controls in Telegram via signed deep-link binding.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                onClick={handleGetTgLink}
                disabled={busy !== null}
                className="rounded-xl border border-sky-500/40 bg-sky-500/15 px-3.5 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-500/25"
              >
                Generate Signed Link Token
              </button>
              <a
                href={`https://t.me/${botUsername}`}
                target="_blank"
                rel="noreferrer"
                className="rounded-xl border border-[#223041] bg-[#111822] px-3.5 py-2 text-xs font-semibold text-slate-200 hover:text-white"
              >
                Open @{botUsername} ↗
              </a>
            </div>
            {tgLink && (
              <a
                href={tgLink}
                target="_blank"
                rel="noreferrer"
                className="mt-3 block truncate rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5 font-mono text-[11px] text-emerald-200 underline"
              >
                {tgLink}
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
