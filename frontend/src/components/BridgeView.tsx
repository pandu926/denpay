import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  Layers,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { apiRequest } from '../lib/api';
import { sendEvmBridgeTransaction } from '../lib/wallets';

interface BridgeViewProps {
  accent: string;
  evmWallet: string | null;
  solanaWallet: string | null;
  onConnectEvm: () => Promise<void>;
  onCardSettled: () => void;
}

export const BridgeView: React.FC<BridgeViewProps> = ({
  accent,
  evmWallet,
  solanaWallet,
  onConnectEvm,
  onCardSettled,
}) => {
  const [chains, setChains] = useState<any[]>([]);
  const [sourceChainId, setSourceChainId] = useState<number>(8453); // Base
  const [amountUsd, setAmountUsd] = useState<string>('50');
  const [mode, setMode] = useState<'card_ramp' | 'wallet'>('card_ramp');
  const [cardType, setCardType] = useState<'online' | 'standard'>('online');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [routes, setRoutes] = useState<any[]>([]);
  const [rampPayment, setRampPayment] = useState<any>(null);
  const [exactTarget, setExactTarget] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [settling, setSettling] = useState(false);
  const [settledMsg, setSettledMsg] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<any>('/api/bridge/chains')
      .then((res) => setChains(res.chains || []))
      .catch(() => {});
  }, []);

  const fetchRoutes = async () => {
    setErr(null);
    setTxHash(null);
    setSettledMsg(null);
    setLoading(true);
    try {
      const amt = parseFloat(amountUsd);
      if (mode === 'card_ramp') {
        const res = await apiRequest<any>('/api/bridge/card-ramp', {
          method: 'POST',
          body: JSON.stringify({
            source_chain_id: sourceChainId,
            amount_usd: amt,
            purpose: 'card',
            card_type: cardType,
            source_address: evmWallet || undefined,
          }),
        });
        setRoutes(res.routes || []);
        setRampPayment(res.payment || null);
        setExactTarget(res.exact_output_target_usdc || null);
      } else {
        const res = await apiRequest<any>('/api/bridge/quote', {
          method: 'POST',
          body: JSON.stringify({
            source_chain_id: sourceChainId,
            amount_usd: amt,
            source_address: evmWallet || undefined,
            destination_solana_address: solanaWallet || undefined,
          }),
        });
        setRoutes(res.routes || []);
        setRampPayment(null);
        setExactTarget(null);
      }
    } catch (e: any) {
      setErr(e.message || 'Failed to fetch cross-chain quotes');
    } finally {
      setLoading(false);
    }
  };

  const handleExecuteEvm = async (route: any) => {
    setErr(null);
    try {
      if (!evmWallet) {
        await onConnectEvm();
      }
      if (!route.tx_request?.to) {
        throw new Error(
          'This quote provider requires opening their widget or connecting an EVM wallet with USDC balance.'
        );
      }
      const hash = await sendEvmBridgeTransaction(sourceChainId, route.tx_request);
      setTxHash(hash);
    } catch (e: any) {
      setErr(e.message || 'EVM transaction failed');
    }
  };

  const handleSandboxSettle = async () => {
    if (!rampPayment?.id) return;
    setSettling(true);
    setErr(null);
    try {
      await apiRequest(`/api/sandbox/payments/${rampPayment.id}/pay`, {
        method: 'POST',
      });
      setSettledMsg(
        `Sandbox settlement completed! Virtual card funded via payment ${rampPayment.id}.`
      );
      onCardSettled();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setSettling(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-sky-300">
              Bring Users to Solana · Multi-Solver Intent Router
            </span>
            <h1 className="mt-2 text-xl font-bold text-white">
              Any-Chain → Solana USDC &amp; Direct-to-Virtual-Card Ramp
            </h1>
            <p className="mt-1 text-xs text-slate-400">
              Compares live quotes across <b>Relay</b>, <b>LI.FI</b>, and <b>deBridge DLN</b> in
              parallel, adds a +0.35% anti-underpaid buffer, and routes exact USDC straight into a
              Vibed one-time Solana checkout address.
            </p>
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        {/* Builder Form */}
        <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-5 lg:col-span-5 space-y-4">
          <div className="flex rounded-xl border border-[#1f2937] bg-[#06090e] p-1">
            <button
              onClick={() => setMode('card_ramp')}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold ${
                mode === 'card_ramp' ? 'bg-[#16202c] text-white' : 'text-slate-400'
              }`}
            >
              <CreditCard className="size-3.5 text-emerald-400" />
              Direct to Virtual Card
            </button>
            <button
              onClick={() => setMode('wallet')}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold ${
                mode === 'wallet' ? 'bg-[#16202c] text-white' : 'text-slate-400'
              }`}
            >
              <Layers className="size-3.5 text-sky-400" />
              To Solana Wallet
            </button>
          </div>

          <div>
            <label className="text-xs font-medium text-slate-400">Origin Network (EVM)</label>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {(chains.length > 0
                ? chains
                : [
                    { chain_id: 8453, name: 'Base', short_name: 'BASE' },
                    { chain_id: 42161, name: 'Arbitrum One', short_name: 'ARB' },
                    { chain_id: 1, name: 'Ethereum', short_name: 'ETH' },
                    { chain_id: 10, name: 'Optimism', short_name: 'OP' },
                    { chain_id: 137, name: 'Polygon', short_name: 'POL' },
                    { chain_id: 56, name: 'BNB Chain', short_name: 'BSC' },
                  ]
              ).map((c) => (
                <button
                  key={c.chain_id}
                  onClick={() => setSourceChainId(c.chain_id)}
                  className={`rounded-xl border px-3 py-2 text-left text-xs font-semibold transition ${
                    sourceChainId === c.chain_id
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                      : 'border-[#1d2734] bg-[#080c12] text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <div>{c.short_name}</div>
                  <div className="truncate text-[10px] font-normal text-slate-400">{c.name}</div>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-xs font-medium text-slate-400">
              {mode === 'card_ramp'
                ? 'Amount to Load on Virtual Card (USD)'
                : 'Amount to Bridge to Solana (USDC)'}
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                type="number"
                value={amountUsd}
                onChange={(e) => setAmountUsd(e.target.value)}
                className="w-full rounded-xl border border-[#1f2937] bg-[#06090e] px-3 py-2.5 font-mono text-sm text-white focus:border-emerald-500/60 focus:outline-none"
              />
              {[25, 50, 100, 250].map((v) => (
                <button
                  key={v}
                  onClick={() => setAmountUsd(String(v))}
                  className="rounded-xl border border-[#1f2937] bg-[#111722] px-2.5 font-mono text-xs text-slate-300 hover:text-white"
                >
                  ${v}
                </button>
              ))}
            </div>
          </div>

          {mode === 'card_ramp' && (
            <div className="rounded-xl border border-[#1d2734] bg-[#080c12] p-3 text-xs">
              <div className="font-semibold text-slate-200">Virtual Card Type</div>
              <div className="mt-2 flex gap-2">
                <button
                  onClick={() => setCardType('online')}
                  className={`flex-1 rounded-lg border px-3 py-2 text-left ${
                    cardType === 'online'
                      ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-200'
                      : 'border-[#1f2937] text-slate-400'
                  }`}
                >
                  <div className="font-semibold">Online Card ($10.05)</div>
                  <div className="text-[10px] opacity-80">Instant · No phone required</div>
                </button>
                <button
                  onClick={() => setCardType('standard')}
                  className={`flex-1 rounded-lg border px-3 py-2 text-left ${
                    cardType === 'standard'
                      ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-200'
                      : 'border-[#1f2937] text-slate-400'
                  }`}
                >
                  <div className="font-semibold">Apple/Google Pay ($20.10)</div>
                  <div className="text-[10px] opacity-80">Tap-to-pay everywhere</div>
                </button>
              </div>
            </div>
          )}

          <button
            onClick={fetchRoutes}
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-xl py-3 text-sm font-bold text-[#04110b] transition hover:opacity-90 disabled:opacity-50"
            style={{ backgroundColor: accent }}
          >
            <Zap className="size-4" />
            {loading
              ? 'Querying Relay, LI.FI & deBridge...'
              : mode === 'card_ramp'
              ? 'Build Exact-Output Virtual Card Ramp'
              : 'Find Best Cross-Chain Route'}
          </button>

          {err && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
              {err}
            </div>
          )}
        </div>

        {/* Live Routes & Checkout Output */}
        <div className="space-y-4 lg:col-span-7">
          {rampPayment && (
            <div className="rounded-2xl border border-emerald-500/30 bg-[#08130e] p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-sm font-bold text-emerald-300">
                    <ShieldCheck className="size-4" />
                    Vibed One-Time Solana USDC Checkout Ready
                  </div>
                  <div className="font-mono text-xs text-slate-200">
                    Payment ID: <span className="text-white">{rampPayment.id}</span>
                  </div>
                  <div className="font-mono text-xs text-slate-300">
                    Vibed Pay Amount: <b>${rampPayment.pay_amount} USDC</b> → Anti-Underpaid Bridge
                    Target: <b className="text-emerald-300">${exactTarget} USDC</b> (+0.35% safety)
                  </div>
                  <div className="font-mono text-[11px] text-slate-400 break-all">
                    Destination Solana Address: {rampPayment.pay_address}
                  </div>
                  <div className="flex flex-wrap gap-2 pt-2">
                    <button
                      onClick={handleSandboxSettle}
                      disabled={settling}
                      className="rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-bold text-[#04110b] hover:bg-emerald-400 disabled:opacity-50"
                    >
                      {settling ? 'Settling...' : '⚡ Simulate Instant Settlement (Sandbox)'}
                    </button>
                    {rampPayment.checkout_url && (
                      <a
                        href={rampPayment.checkout_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 px-3 py-2 text-xs font-medium text-emerald-200 hover:bg-emerald-500/10"
                      >
                        Hosted Checkout <ExternalLink className="size-3.5" />
                      </a>
                    )}
                  </div>
                </div>
                {rampPayment.solana_pay_url && (
                  <div className="rounded-xl bg-white p-2.5">
                    <QRCodeSVG value={rampPayment.solana_pay_url} size={112} />
                  </div>
                )}
              </div>

              {settledMsg && (
                <div className="mt-3 flex items-center gap-2 rounded-xl bg-emerald-500/15 p-3 text-xs font-medium text-emerald-200">
                  <CheckCircle2 className="size-4 shrink-0" />
                  {settledMsg}
                </div>
              )}
            </div>
          )}

          {/* Multi-Solver Route Cards */}
          <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-white">Live Cross-Chain Solver Quotes</h2>
              <span className="font-mono text-[11px] text-slate-400">
                {routes.length} routes ranked by net output &amp; speed
              </span>
            </div>

            <div className="mt-3 space-y-3">
              {routes.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#1f2b3a] p-8 text-center text-xs text-slate-500">
                  Select an origin chain and click <b>Build Exact-Output Virtual Card Ramp</b> to
                  compare live Relay, LI.FI, and deBridge quotes into Solana USDC.
                </div>
              ) : (
                routes.map((r, i) => (
                  <div
                    key={r.provider + i}
                    className={`rounded-xl border p-4 transition ${
                      i === 0
                        ? 'border-emerald-500/40 bg-emerald-500/5'
                        : 'border-[#1d2734] bg-[#080c12]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-white">{r.provider}</span>
                        {(r.badges || []).map((b: string) => (
                          <span
                            key={b}
                            className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-emerald-300"
                          >
                            {b.replace('_', ' ')}
                          </span>
                        ))}
                      </div>
                      <span className="font-mono text-xs text-slate-400">
                        Score <b className="text-white">{r.efficiency_score}/100</b> ·{' '}
                        {r.latency_ms}ms
                      </span>
                    </div>

                    <div className="mt-3 grid grid-cols-3 gap-3 font-mono text-xs">
                      <div>
                        <div className="text-[10px] text-slate-500">YOU SEND ({r.source_chain_name})</div>
                        <div className="font-semibold text-white">
                          {r.amount_in_human} {r.source_token_symbol}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">SOLANA USDC DELIVERED</div>
                        <div className="font-bold text-emerald-300">${r.expected_usdc_out} USDC</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">FEE · ETA</div>
                        <div className="flex items-center gap-1 text-slate-200">
                          ${r.total_fee_usd} · <Clock className="size-3 text-slate-400" />~
                          {r.eta_seconds}s
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center justify-between border-t border-[#161f2c] pt-3">
                      <span className="text-[11px] text-slate-400">
                        {r.is_live_quote
                          ? 'Live executable bridge quote verified via API'
                          : 'Indicative route estimate'}
                      </span>
                      <button
                        onClick={() => handleExecuteEvm(r)}
                        className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/20"
                      >
                        {evmWallet ? 'Sign Bridge TX' : 'Connect EVM & Bridge'}
                        <ArrowRight className="size-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {txHash && (
              <div className="mt-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 font-mono text-xs text-emerald-200">
                Bridge TX Broadcast: {txHash}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
