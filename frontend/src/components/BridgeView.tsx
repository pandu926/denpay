import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  Sparkles,
  Wifi,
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

const DEFAULT_CHAINS = [
  { chain_id: 8453, name: 'Base', short_name: 'Base' },
  { chain_id: 42161, name: 'Arbitrum One', short_name: 'Arbitrum' },
  { chain_id: 1, name: 'Ethereum', short_name: 'Ethereum' },
  { chain_id: 10, name: 'Optimism', short_name: 'Optimism' },
  { chain_id: 137, name: 'Polygon', short_name: 'Polygon' },
  { chain_id: 56, name: 'BNB Chain', short_name: 'BNB Chain' },
];

export const BridgeView: React.FC<BridgeViewProps> = ({
  accent,
  evmWallet,
  solanaWallet,
  onConnectEvm,
  onCardSettled,
}) => {
  const [chains, setChains] = useState<any[]>(DEFAULT_CHAINS);
  const [sourceChainId, setSourceChainId] = useState<number>(8453);
  const [amountUsd, setAmountUsd] = useState<string>('250');
  const [mode, setMode] = useState<'card_ramp' | 'wallet'>('card_ramp');
  const [cardType, setCardType] = useState<'online' | 'standard'>('online');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [routes, setRoutes] = useState<any[]>([]);
  const [rampPayment, setRampPayment] = useState<any>(null);
  const [exactTarget, setExactTarget] = useState<string | null>(null);
  const [intents, setIntents] = useState<any[]>([]);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [settling, setSettling] = useState(false);
  const [settledMsg, setSettledMsg] = useState<string | null>(null);

  const loadHistory = () => {
    apiRequest<any>('/api/bridge/intents')
      .then((res) => setIntents(res.intents || []))
      .catch(() => {});
  };

  useEffect(() => {
    apiRequest<any>('/api/bridge/chains')
      .then((res) => {
        if (res.chains?.length) setChains(res.chains);
      })
      .catch(() => {});
    loadHistory();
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
        loadHistory();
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
      if (!evmWallet) await onConnectEvm();
      if (!route?.tx_request?.to) {
        throw new Error(
          'Connect an EVM wallet with USDC balance or use the Solana Pay QR / Sandbox Settlement button.'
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
      await apiRequest(`/api/sandbox/payments/${rampPayment.id}/pay`, { method: 'POST' });
      setSettledMsg(`Funded! Virtual card settled via Vibed payment ${rampPayment.id}.`);
      onCardSettled();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setSettling(false);
    }
  };

  const bestRoute = routes[0] || null;
  const secondaryRoutes = routes.slice(1);
  const qrValue =
    rampPayment?.solana_pay_url ||
    rampPayment?.checkout_url ||
    `https://denpay.rbexp.com/?fund=${amountUsd}&chain=${sourceChainId}`;

  return (
    <div className="mx-auto max-w-[1040px] space-y-6 py-2">
      {/* Centered Stripe-Like Zero-Knowledge Header (Mockup #4) */}
      <div className="text-center">
        <h1 className="text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
          Fund Your Virtual Card from Any Network
        </h1>
        <p className="mt-2 text-sm text-slate-400">
          Automatic best route into Solana — no manual bridging required.
        </p>
      </div>

      {/* Main Centered 2-Column Checkout Card (Pixel-Faithful to Mockup #4) */}
      <div className="obsidian-card rounded-3xl p-6 shadow-2xl sm:p-8">
        <div className="grid gap-8 lg:grid-cols-12">
          {/* LEFT SIDE: Network Chips + Large Amount + Best Route Auto-Selected */}
          <div className="space-y-5 lg:col-span-6">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Source Network
              </span>
              <div className="flex rounded-lg border border-[#1d2734] bg-[#070a0f] p-0.5 text-[11px]">
                <button
                  onClick={() => setMode('card_ramp')}
                  className={`rounded-md px-2.5 py-1 font-semibold ${
                    mode === 'card_ramp' ? 'bg-[#172130] text-emerald-300' : 'text-slate-400'
                  }`}
                >
                  Virtual Card
                </button>
                <button
                  onClick={() => setMode('wallet')}
                  className={`rounded-md px-2.5 py-1 font-semibold ${
                    mode === 'wallet' ? 'bg-[#172130] text-sky-300' : 'text-slate-400'
                  }`}
                >
                  Solana Wallet
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              {chains.map((c) => {
                const active = sourceChainId === c.chain_id;
                return (
                  <button
                    key={c.chain_id}
                    onClick={() => setSourceChainId(c.chain_id)}
                    className={`rounded-xl border px-3 py-2.5 text-left text-xs font-semibold transition ${
                      active
                        ? 'border-emerald-400/70 bg-emerald-500/12 text-white shadow-sm shadow-emerald-500/10'
                        : 'border-[#1d2734] bg-[#080c12] text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    {c.name.replace(' One', '')}
                  </button>
                );
              })}
            </div>

            <div>
              <label className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Amount
              </label>
              <div className="mt-2 flex items-center justify-between rounded-xl border border-[#1f2a38] bg-[#070a0f] px-4 py-3">
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-2xl font-bold text-slate-400">$</span>
                  <input
                    type="number"
                    value={amountUsd}
                    onChange={(e) => setAmountUsd(e.target.value)}
                    className="w-36 bg-transparent font-mono text-2xl font-bold text-white focus:outline-none"
                  />
                </div>
                <span className="rounded-lg bg-[#141c27] px-2.5 py-1 font-mono text-xs font-semibold text-slate-300">
                  USD
                </span>
              </div>
              <div className="mt-2 flex gap-2">
                {[25, 50, 100, 250].map((v) => (
                  <button
                    key={v}
                    onClick={() => setAmountUsd(String(v))}
                    className="rounded-lg border border-[#1c2635] bg-[#0a0f16] px-2.5 py-1 font-mono text-[11px] text-slate-300 hover:border-emerald-500/40 hover:text-white"
                  >
                    ${v}
                  </button>
                ))}
                {mode === 'card_ramp' && (
                  <select
                    value={cardType}
                    onChange={(e) => setCardType(e.target.value as any)}
                    className="ml-auto rounded-lg border border-[#1c2635] bg-[#0a0f16] px-2 py-1 text-[11px] text-slate-300"
                  >
                    <option value="online">Online Card ($10.05)</option>
                    <option value="standard">Apple/Google Pay ($20.10)</option>
                  </select>
                )}
              </div>
            </div>

            {/* Auto-Selected Best Route Pill + Secondary Comparison Rows */}
            <div className="space-y-2">
              <div className="rounded-xl border border-emerald-500/45 bg-emerald-500/10 px-4 py-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-semibold text-emerald-200">
                    <Sparkles className="size-3.5 text-emerald-400" />
                    {bestRoute
                      ? `Best Route Auto-Selected · ${bestRoute.provider} · $${bestRoute.total_fee_usd} fee · ~${bestRoute.eta_seconds}s`
                      : 'Click "Find Best Route" to compare live Relay, LI.FI & deBridge quotes'}
                  </span>
                </div>
                {bestRoute && (
                  <div className="mt-1 font-mono text-[11px] text-emerald-300/90">
                    Solana USDC Delivered: ${bestRoute.expected_usdc_out} · Efficiency{' '}
                    {bestRoute.efficiency_score}/100 ({bestRoute.latency_ms}ms)
                  </div>
                )}
              </div>

              {secondaryRoutes.map((r, idx) => (
                <div
                  key={r.provider + idx}
                  className="flex items-center justify-between rounded-xl border border-[#192330] bg-[#080c12] px-4 py-2.5 font-mono text-[11px] text-slate-400"
                >
                  <span>
                    {r.provider} · <b className="text-slate-200">${r.expected_usdc_out} USDC</b> ·
                    fee ${r.total_fee_usd}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded bg-[#141c27] px-2 py-0.5 text-[10px]">
                    <Clock className="size-3" />~{r.eta_seconds}s
                  </span>
                </div>
              ))}
            </div>

            {err && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
                {err}
              </div>
            )}
          </div>

          {/* RIGHT SIDE: Matte Virtual Card Preview + Exact Breakdown + White QR + Emerald CTA */}
          <div className="flex flex-col justify-between space-y-5 border-t border-[#18212d] pt-6 lg:col-span-6 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
            {/* Sleek Matte-Black DenPay VIRTUAL Card Preview */}
            <div className="titanium-card mx-auto w-full max-w-[320px] rounded-2xl border border-white/10 p-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span
                    className="flex size-5 items-center justify-center rounded text-[10px] font-black text-[#04110b]"
                    style={{ backgroundColor: accent }}
                  >
                    D
                  </span>
                  <span className="text-sm font-bold text-white">DenPay</span>
                </div>
                <span className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[9px] font-bold tracking-wider text-emerald-300">
                  VIRTUAL
                </span>
              </div>
              <div className="mt-6 flex items-center justify-between">
                <div className="h-7 w-10 rounded-md bg-gradient-to-br from-slate-300 to-slate-500 opacity-85" />
                <Wifi className="size-4 rotate-90 text-slate-400" />
              </div>
              <div className="mt-6 font-mono text-xs tracking-widest text-slate-300">
                •••• &nbsp;•••• &nbsp;•••• &nbsp;4829
              </div>
            </div>

            <div className="flex items-center justify-between border-y border-[#18212d] py-3 text-xs">
              <span className="font-mono font-bold text-white">
                ${Number(amountUsd || 0).toFixed(2)} loaded
              </span>
              <span className="font-mono text-slate-400">
                {exactTarget
                  ? `Bridge Target: $${exactTarget} (+0.35% safe)`
                  : `Funding amount: $${Number(amountUsd || 0).toFixed(2)}`}
              </span>
            </div>

            {/* Crisp White QR Code Box */}
            <div className="flex flex-col items-center">
              <div className="rounded-2xl bg-white p-3.5 shadow-lg">
                <QRCodeSVG value={qrValue} size={126} />
                <div className="mt-1.5 text-center text-[10px] font-semibold text-slate-700">
                  {rampPayment ? 'Scan with Solana Pay' : 'Preview QR · Generate to lock'}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <button
                onClick={fetchRoutes}
                disabled={loading}
                className="w-full rounded-xl py-3.5 text-sm font-bold text-[#04110b] transition hover:opacity-90 disabled:opacity-50"
                style={{ backgroundColor: accent }}
              >
                {loading
                  ? 'Querying Relay, LI.FI & deBridge...'
                  : rampPayment
                  ? 'Refresh Live Routes & Checkout'
                  : 'Fund Virtual Card'}
              </button>

              {rampPayment && (
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={handleSandboxSettle}
                    disabled={settling}
                    className="flex-1 rounded-xl border border-emerald-500/40 bg-emerald-500/15 py-2 text-xs font-bold text-emerald-200 hover:bg-emerald-500/25"
                  >
                    {settling ? 'Settling...' : '⚡ Simulate Instant Pay (Sandbox)'}
                  </button>
                  {bestRoute && (
                    <button
                      onClick={() => handleExecuteEvm(bestRoute)}
                      className="inline-flex items-center gap-1 rounded-xl border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-500/20"
                    >
                      Sign EVM <ArrowRight className="size-3.5" />
                    </button>
                  )}
                  {rampPayment.checkout_url && (
                    <a
                      href={rampPayment.checkout_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-xl border border-[#243244] px-3 py-2 text-xs text-slate-300 hover:text-white"
                    >
                      Checkout <ExternalLink className="size-3" />
                    </a>
                  )}
                </div>
              )}

              {settledMsg && (
                <div className="flex items-center gap-2 rounded-xl bg-emerald-500/15 p-3 text-xs font-medium text-emerald-200">
                  <CheckCircle2 className="size-4 shrink-0" />
                  {settledMsg}
                </div>
              )}
              {txHash && (
                <div className="rounded-xl bg-sky-500/15 p-3 font-mono text-xs text-sky-200 break-all">
                  EVM TX Hash: {txHash}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Cross-Chain Intent History Table */}
      <div className="obsidian-card rounded-2xl p-5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-bold text-white">
            <History className="size-4 text-emerald-400" />
            Recent Cross-Chain Bridge Intents ({intents.length})
          </h2>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-[#18212d] text-[10px] uppercase text-slate-500">
              <tr>
                <th className="pb-2">Origin</th>
                <th className="pb-2">Solver</th>
                <th className="pb-2">Output Solana</th>
                <th className="pb-2">ETA</th>
                <th className="pb-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#131b26]">
              {intents.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-5 text-center text-slate-500">
                    No cross-chain intents recorded yet. Click "Fund Virtual Card" above to route
                    from any EVM network onto Solana.
                  </td>
                </tr>
              ) : (
                intents.map((it) => (
                  <tr key={it.id}>
                    <td className="py-2.5 text-slate-200">{it.source_chain_name}</td>
                    <td className="py-2.5 text-emerald-300">{it.provider}</td>
                    <td className="py-2.5 text-white">${Number(it.expected_usdc_out).toFixed(2)} USDC</td>
                    <td className="py-2.5 text-slate-400">~{it.eta_seconds}s</td>
                    <td className="py-2.5">
                      <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] uppercase text-emerald-300">
                        {it.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
