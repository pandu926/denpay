import { VirtualCard } from './VirtualCard';
import React, { useEffect, useState } from 'react';
import { ArrowRight, Check, Clock, ExternalLink } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { apiRequest } from '../lib/api';
import { sendEvmBridgeTransaction } from '../lib/wallets';

interface BridgeViewProps {
  sandbox: boolean;
  accent: string;
  evmWallet: string | null;
  solanaWallet: string | null;
  onConnectEvm: () => Promise<void>;
  onCardSettled: () => void;
}

const DEFAULT_CHAINS = [
  { chain_id: 8453, name: 'Base' },
  { chain_id: 42161, name: 'Arbitrum' },
  { chain_id: 1, name: 'Ethereum' },
  { chain_id: 10, name: 'Optimism' },
  { chain_id: 137, name: 'Polygon' },
  { chain_id: 56, name: 'BNB Chain' },
];

export const BridgeView: React.FC<BridgeViewProps> = ({
  sandbox,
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
    const timer = setInterval(loadHistory, 20000);
    return () => clearInterval(timer);
  }, []);

  const currentQuery = React.useRef(0);
  const fetchRoutes = async () => {
    const id = ++currentQuery.current;
    setRoutes([]);
    setRampPayment(null);
    setExactTarget(null);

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
        if (id !== currentQuery.current) return;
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
        if (id !== currentQuery.current) return;
        setRoutes(res.routes || []);
        setRampPayment(null);
        setExactTarget(null);
      }
    } catch (e: any) {
      setErr(e.message || 'Failed to quote routes');
    } finally {
      setLoading(false);
    }
  };

  const handleExecuteEvm = async (route: any) => {
    setErr(null);
    try {
      if (!evmWallet) await onConnectEvm();
      if (!route?.tx_request?.to) {
        throw new Error('Use Solana Pay QR or Sandbox Settlement for test mode.');
      }
      const hash = await sendEvmBridgeTransaction(sourceChainId, route.tx_request);
      setTxHash(hash);
      if (rampPayment?.id) {
        await apiRequest('/api/bridge/submitted', {
          method: 'POST',
          body: JSON.stringify({ payment_id: rampPayment.id, hash }),
        }).catch(() => setErr('Transfer submitted. Could not save its reference.'));
        loadHistory();
      }
    } catch (e: any) {
      setErr(e.message || 'EVM bridge failed');
    }
  };

  const handleSandboxSettle = async () => {
    if (!rampPayment?.id) return;
    setSettling(true);
    setErr(null);
    try {
      await apiRequest(`/api/sandbox/payments/${rampPayment.id}/pay`, { method: 'POST' });
      setSettledMsg('Payment simulation submitted.');
      onCardSettled();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setSettling(false);
    }
  };

  const bestRoute = routes[0] || null;
  const secondaryRoutes = routes.slice(1);
  const qrValue = rampPayment?.solana_pay_url || rampPayment?.checkout_url;
  useEffect(() => {
    currentQuery.current++;
    setRoutes([]);
    setRampPayment(null);
    setExactTarget(null);
    setErr(null);
    setTxHash(null);
  }, [mode, sourceChainId, cardType, amountUsd, evmWallet, solanaWallet]);
  return (
    <div className="mx-auto max-w-[960px] space-y-5">
      <div className="text-left">
        <h1 className="text-2xl font-semibold tracking-[-0.03em] text-white sm:text-3xl">
          Transfer USDC
        </h1>
        <p className="mt-1.5 text-xs text-[#8e929b] sm:text-sm">
          Choose a network and destination on Solana.
        </p>
      </div>

      <div className="surface-panel rounded-2xl p-4 sm:p-8">
        <div className="grid gap-8 lg:grid-cols-12">
          {/* Left Side */}
          <fieldset disabled={loading || settling} className="min-w-0 space-y-5 lg:col-span-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[11px] uppercase tracking-wider text-[#737882]">
                Destination
              </span>
              <div className="flex rounded-lg border border-white/[0.08] bg-[#050507] p-0.5 text-[11px]">
                <button
                  onClick={() => setMode('card_ramp')}
                  className={`rounded-md px-2.5 py-1 font-medium ${
                    mode === 'card_ramp' ? 'bg-white/12 text-white' : 'text-[#737882]'
                  }`}
                >
                  Virtual Card
                </button>
                <button
                  onClick={() => setMode('wallet')}
                  className={`rounded-md px-2.5 py-1 font-medium ${
                    mode === 'wallet' ? 'bg-white/12 text-white' : 'text-[#737882]'
                  }`}
                >
                  Solana Wallet
                </button>
              </div>
            </div>

            <h2 className="text-sm">Source network</h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {chains.map((c) => {
                const active = sourceChainId === c.chain_id;
                return (
                  <button
                    key={c.chain_id}
                    onClick={() => setSourceChainId(c.chain_id)}
                    className={`truncate rounded-lg border px-3 py-2 text-left text-xs font-medium transition ${
                      active
                        ? 'border-emerald-400/60 bg-emerald-500/10 text-white'
                        : 'border-white/[0.08] bg-[#050507] text-[#8e929b] hover:border-white/20 hover:text-white'
                    }`}
                  >
                    {c.name.replace(' One', '')}
                  </button>
                );
              })}
            </div>

            <div className="min-w-0">
              <label className="font-mono text-[11px] uppercase tracking-wider text-[#737882]">
                Amount
              </label>
              <div className="mt-2 flex min-w-0 items-center justify-between gap-2 rounded-lg border border-white/[0.1] bg-[#050507] px-3.5 py-2.5">
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <span className="font-mono text-xl text-[#737882]">$</span>
                  <input
                    type="number"
                    aria-label="Amount in USD"
                    value={amountUsd}
                    onChange={(e) => setAmountUsd(e.target.value)}
                    className="w-full min-w-0 bg-transparent font-mono text-2xl font-semibold text-white focus:outline-none"
                  />
                </div>
                <span className="shrink-0 rounded bg-white/[0.08] px-2 py-0.5 font-mono text-[11px] text-[#c4c9d2]">
                  USD
                </span>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                {[25, 50, 100, 250].map((v) => (
                  <button
                    key={v}
                    onClick={() => setAmountUsd(String(v))}
                    className="rounded-md border border-white/[0.08] px-2.5 py-1 font-mono text-[11px] text-[#8e929b] hover:text-white"
                  >
                    ${v}
                  </button>
                ))}
                {mode === 'card_ramp' && (
                  <select
                    value={cardType}
                    onChange={(e) => setCardType(e.target.value as any)}
                    className="w-full rounded-md border border-white/[0.08] bg-[#050507] px-2.5 py-1.5 text-[11px] text-[#c4c9d2] sm:ml-auto sm:w-auto"
                  >
                    <option value="online">Online virtual card</option>
                    <option value="standard">Standard virtual card</option>
                  </select>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <div className="rounded-lg border border-white/[0.1] bg-white/[0.03] px-3.5 py-3 text-xs">
                {bestRoute ? (
                  <div>
                    <div className="font-medium text-white">
                      {bestRoute.is_live_quote ? 'Quote' : 'Estimate'} ·{' '}
                      <span className="text-white">{bestRoute.provider}</span> · $
                      {bestRoute.total_fee_usd} fee · ~{bestRoute.eta_seconds}s
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-[#8e929b]">
                      Estimated output ${bestRoute.expected_usdc_out} Solana USDC (
                      {bestRoute.latency_ms}ms)
                    </div>
                  </div>
                ) : (
                  <div className="text-[#8e929b]">No quote yet.</div>
                )}
              </div>

              {secondaryRoutes.map((r, idx) => (
                <div
                  key={r.provider + idx}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#050507] px-3.5 py-2 font-mono text-[11px] text-[#737882]"
                >
                  <span className="truncate">
                    {r.provider} · ${r.expected_usdc_out}
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1">
                    <Clock className="size-3" />~{r.eta_seconds}s
                  </span>
                </div>
              ))}
            </div>

            {err && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
                {err}
              </div>
            )}
          </fieldset>

          {/* Right Side */}
          <div className="flex min-w-0 flex-col justify-between space-y-5 border-t border-white/[0.07] pt-6 lg:col-span-6 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
            {mode === 'card_ramp' ? (
              <VirtualCard />
            ) : (
              <div>
                <h2>Solana wallet</h2>
                <p className="break-all text-sm text-gray-400">
                  {solanaWallet || 'Connect a Solana wallet to receive funds.'}
                </p>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 border-y border-white/[0.07] py-3 font-mono text-xs">
              <span className="font-semibold text-white">
                ${Number(amountUsd || 0).toFixed(2)} requested
              </span>
              <span className="text-[#737882]">
                {exactTarget ? `Target $${exactTarget} (+0.35%)` : 'USD'}
              </span>
            </div>

            {!sandbox && qrValue && (
              <div className="flex justify-center">
                <div className="rounded-xl bg-white p-3">
                  <QRCodeSVG value={qrValue} size={116} />
                  <div className="mt-1 text-center text-[10px] font-medium text-slate-600">
                    {rampPayment.solana_pay_url ? 'Solana Pay' : 'Checkout'}
                  </div>
                </div>
              </div>
            )}

            <div className="space-y-2">
              <button
                onClick={fetchRoutes}
                disabled={loading || !(Number(amountUsd) > 0)}
                className="w-full rounded-lg py-3 text-xs font-semibold text-[#050507] transition hover:opacity-90 disabled:opacity-40"
                style={{ backgroundColor: accent }}
              >
                {loading
                  ? 'Quoting Relay, LI.FI & deBridge...'
                  : rampPayment
                    ? 'Create another request'
                    : mode === 'card_ramp'
                      ? sandbox
                        ? 'Create test payment'
                        : 'Create payment request'
                      : 'Compare routes'}
              </button>

              {(rampPayment || bestRoute) && (
                <div className="flex flex-wrap gap-2">
                  {sandbox && rampPayment && (
                    <button
                      onClick={handleSandboxSettle}
                      disabled={settling}
                      className="flex-1 rounded-lg bg-[#f5f5f7] py-2 text-xs font-semibold text-[#050507]"
                    >
                      {settling ? 'Settling...' : 'Simulate payment'}
                    </button>
                  )}
                  {bestRoute?.is_live_quote &&
                    bestRoute.tx_request?.to &&
                    evmWallet &&
                    (mode === 'wallet' ? solanaWallet : !sandbox) && (
                      <button
                        onClick={() => handleExecuteEvm(bestRoute)}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-3 py-2 text-xs text-white"
                      >
                        Review mainnet transfer <ArrowRight className="size-3" />
                      </button>
                    )}
                  {!sandbox && rampPayment?.checkout_url && (
                    <a
                      href={rampPayment.checkout_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-3 py-2 text-xs text-[#8e929b] hover:text-white"
                    >
                      Checkout <ExternalLink className="size-3" />
                    </a>
                  )}
                </div>
              )}

              {settledMsg && (
                <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs text-emerald-200">
                  <Check className="size-3.5 shrink-0" />
                  {settledMsg}
                </div>
              )}
              {txHash && (
                <div className="rounded-lg border border-white/15 p-2.5 font-mono text-[11px] text-white break-all">
                  TX: {txHash}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Recent Intents (Only renders table when non-empty to avoid dead empty boxes!) */}
      {intents.length > 0 && (
        <div className="surface-panel rounded-xl p-5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#8e929b]">
            Recent transfer requests ({intents.length})
          </h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left font-mono text-xs">
              <tbody className="divide-y divide-white/[0.06]">
                {intents.map((it) => (
                  <tr key={it.id}>
                    <td className="py-2.5 text-white">
                      {it.source_chain_name}
                      {it.source_tx_hash && (
                        <small className="block" title={it.source_tx_hash}>
                          {it.source_tx_hash.slice(0, 12)}…
                        </small>
                      )}
                    </td>
                    <td className="py-2.5 text-emerald-400">{it.provider}</td>
                    <td className="py-2.5 text-white">
                      ${Number(it.expected_usdc_out).toFixed(2)}
                    </td>
                    <td className="py-2.5 text-[#737882]">~{it.eta_seconds}s</td>
                    <td className="py-2.5 text-right uppercase text-[#8e929b]">{it.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
