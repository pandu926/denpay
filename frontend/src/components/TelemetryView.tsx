import React, { useEffect, useState } from 'react';
import { Check, RefreshCw } from 'lucide-react';
import { TelemetryEvent, apiRequest } from '../lib/api';

interface TelemetryViewProps {
  telemetryEvents: TelemetryEvent[];
  publicConfig: any;
}

export const TelemetryView: React.FC<TelemetryViewProps> = ({
  telemetryEvents,
  publicConfig,
}) => {
  const [summary, setSummary] = useState<any>(null);
  const [tokenUtil, setTokenUtil] = useState<any>(null);
  const [ledger, setLedger] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  // Non-blocking independent fetches so every section renders immediately as it arrives!
  const load = () => {
    setLoading(true);
    let doneCount = 0;
    const bump = () => {
      doneCount += 1;
      if (doneCount >= 3) setLoading(false);
    };
    apiRequest<any>('/api/telemetry/summary')
      .then((s) => setSummary(s))
      .catch(() => {})
      .finally(bump);
    apiRequest<any>('/api/token/utility')
      .then((t) => setTokenUtil(t))
      .catch(() => {})
      .finally(bump);
    apiRequest<any>('/api/telemetry/ledger')
      .then((l) => setLedger(l))
      .catch(() => {})
      .finally(bump);
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="space-y-8 pt-2">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-5">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">
            System Status, Audit &amp; Tokenomics
          </h1>
          <p className="mt-1 text-xs text-[#8e929b]">
            Live Solana RPC slot, autonomous OHLCV volatility monitor, HMAC-SHA256 webhooks, and
            DenPay holder economics.
          </p>
        </div>
        <button
          onClick={load}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/[0.04]"
        >
          <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Live Key Metrics Row */}
      <div className="grid grid-cols-2 gap-4 font-mono lg:grid-cols-4">
        <div className="surface-panel rounded-xl p-4">
          <div className="text-[10px] uppercase text-[#5c606a]">Solana Mainnet Slot</div>
          <div className="mt-1.5 text-lg font-semibold text-white">
            {summary?.solana_mainnet?.slot?.toLocaleString() ?? 'Syncing...'}
          </div>
          <div className="mt-1 text-[10px] text-[#737882]">
            {summary?.solana_mainnet?.rpc || 'alchemy_primary'}
          </div>
        </div>
        <div className="surface-panel rounded-xl p-4">
          <div className="text-[10px] uppercase text-[#5c606a]">Live SOL Volatility</div>
          <div className="mt-1.5 text-lg font-semibold text-white">
            {summary?.sol_market_risk
              ? `${(Number(summary.sol_market_risk.realized_volatility_pct) * 100).toFixed(1)}%`
              : 'Syncing...'}
          </div>
          <div className="mt-1 text-[10px] text-[#737882]">
            SOL ${Number(summary?.sol_market_risk?.price_usd ?? 0).toFixed(2)}
          </div>
        </div>
        <div className="surface-panel rounded-xl p-4">
          <div className="text-[10px] uppercase text-[#5c606a]">Vibed API Balance</div>
          <div className="mt-1.5 text-lg font-semibold text-white">
            {summary?.vibed_api_balance
              ? `$${Number(summary.vibed_api_balance.balance_usd).toFixed(2)}`
              : 'Syncing...'}
          </div>
          <div className="mt-1 text-[10px] text-[#737882]">
            Cards: {summary?.counts?.virtual_cards ?? 0} · Ledger:{' '}
            {ledger?.ledger?.data?.length ?? 0}
          </div>
        </div>
        <div className="surface-panel rounded-xl p-4">
          <div className="text-[10px] uppercase text-[#5c606a]">Webhook HMAC</div>
          <div className="mt-1.5 text-lg font-semibold text-emerald-400">
            {publicConfig?.webhook_secret_configured ? 'ENFORCED' : 'PENDING'}
          </div>
          <div className="mt-1 text-[10px] text-[#737882]">
            Risk events: {summary?.counts?.risk_actions ?? 0}
          </div>
        </div>
      </div>

      {/* Tokenomics & Dual-Fee Tiers */}
      {tokenUtil && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white">
                DenPay Token Tiers &amp; Revenue Economics
              </h2>
              <p className="text-xs text-[#8e929b]">
                Terminal fee {tokenUtil.protocol_economics?.terminal_total_fee_pct}% · Virtual card
                top-up fee {tokenUtil.protocol_economics?.card_topup_partner_fee_range_pct}
              </p>
            </div>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {(tokenUtil.tiers || []).map((tier: any) => (
              <div key={tier.id} className="surface-panel rounded-xl p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white">{tier.name}</span>
                  <span className="font-mono text-[10px] text-emerald-400">
                    {tier.min_tokens === 0
                      ? 'FREE'
                      : `${Number(tier.min_tokens).toLocaleString()}+`}
                  </span>
                </div>
                <ul className="mt-2.5 space-y-1 text-[11px] text-[#8e929b]">
                  {(tier.perks || []).map((pk: string, i: number) => (
                    <li key={i}>• {pk}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Persisted HMAC Webhook Audit Trail & SSE */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="surface-panel min-w-0 rounded-xl p-5 lg:col-span-7">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#8e929b]">
            Signed Webhook Audit (PostgreSQL ACID)
          </h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left font-mono text-xs">
              <thead className="border-b border-white/[0.06] text-[10px] uppercase text-[#5c606a]">
                <tr>
                  <th className="pb-2">Event ID</th>
                  <th className="pb-2">Type</th>
                  <th className="pb-2">HMAC</th>
                  <th className="pb-2">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {(summary?.recent_webhooks || []).length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-5 text-[#5c606a]">
                      No webhook events received yet.
                    </td>
                  </tr>
                ) : (
                  summary.recent_webhooks.map((w: any) => (
                    <tr key={w.event_id}>
                      <td className="py-2 text-[#c4c9d2]">{w.event_id.slice(0, 14)}…</td>
                      <td className="py-2 text-white">{w.event_type}</td>
                      <td className="py-2 text-emerald-400">
                        <span className="inline-flex items-center gap-1">
                          <Check className="size-3" />
                          {w.signature_valid ? 'OK' : 'NO'}
                        </span>
                      </td>
                      <td className="py-2 text-[#5c606a]">
                        {new Date(w.received_at).toLocaleTimeString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="surface-panel min-w-0 rounded-xl p-5 lg:col-span-5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#8e929b]">
            Live Telemetry Stream ({telemetryEvents.length})
          </h2>
          <div className="mt-3 max-h-[280px] space-y-2 overflow-y-auto font-mono text-[11px]">
            {telemetryEvents.length === 0 ? (
              <div className="text-[#5c606a]">Listening on /api/telemetry/stream...</div>
            ) : (
              telemetryEvents.map((e) => (
                <div key={e.id} className="border-b border-white/[0.05] pb-2">
                  <div className="font-semibold text-white">
                    [{e.category}] {e.title}
                  </div>
                  <div className="mt-0.5 text-[#8e929b] break-words">{e.detail}</div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
