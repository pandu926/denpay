import React, { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Coins,
  Database,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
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

  const load = async () => {
    setLoading(true);
    try {
      const [sum, tok, led] = await Promise.all([
        apiRequest<any>('/api/telemetry/summary'),
        apiRequest<any>('/api/token/utility').catch(() => null),
        apiRequest<any>('/api/telemetry/ledger').catch(() => null),
      ]);
      setSummary(sum);
      setTokenUtil(tok);
      setLedger(led);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="space-y-5">
      <div className="obsidian-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-5">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-bold text-white">
            <ShieldCheck className="size-5 text-emerald-400" />
            Glass Box Production Telemetry, Ledger &amp; Tokenomics
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Live HMAC-SHA256 webhook verification, Autonomous Solana Risk Monitor, Vibed Partner
            Ledger, and DenPay Holder Tier Economics.
          </p>
        </div>
        <button
          onClick={load}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#243244] bg-[#111822] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#172231]"
        >
          <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Audit
        </button>
      </div>

      {/* System Metrics */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 font-mono">
        <div className="obsidian-card rounded-2xl p-4">
          <div className="text-[10px] uppercase text-slate-500">Solana Mainnet Slot</div>
          <div className="mt-1 text-xl font-bold text-emerald-300">
            {summary?.solana_mainnet?.slot?.toLocaleString() ?? '—'}
          </div>
          <div className="mt-1 text-[10px] text-slate-400">
            RPC: {summary?.solana_mainnet?.rpc || 'alchemy_primary'}
          </div>
        </div>
        <div className="obsidian-card rounded-2xl p-4">
          <div className="text-[10px] uppercase text-slate-500">Autonomous SOL Vol (OHLCV)</div>
          <div className="mt-1 text-xl font-bold text-white">
            {summary?.sol_market_risk
              ? `${(Number(summary.sol_market_risk.realized_volatility_pct) * 100).toFixed(1)}%`
              : '—'}
          </div>
          <div className="mt-1 text-[10px] text-slate-400">
            SOL ${Number(summary?.sol_market_risk?.price_usd ?? 0).toFixed(2)} · 90s Worker
          </div>
        </div>
        <div className="obsidian-card rounded-2xl p-4">
          <div className="text-[10px] uppercase text-slate-500">Vibed API Balance</div>
          <div className="mt-1 text-xl font-bold text-white">
            ${Number(summary?.vibed_api_balance?.balance_usd ?? 0).toFixed(2)}
          </div>
          <div className="mt-1 text-[10px] text-slate-400">
            Cards: {summary?.counts?.virtual_cards ?? 0} · Intents:{' '}
            {summary?.counts?.cross_chain_intents ?? 0}
          </div>
        </div>
        <div className="obsidian-card rounded-2xl p-4">
          <div className="text-[10px] uppercase text-slate-500">Webhook Security</div>
          <div className="mt-1 text-xl font-bold text-emerald-300">
            {publicConfig?.webhook_secret_configured ? 'HMAC ENFORCED' : 'PENDING'}
          </div>
          <div className="mt-1 text-[10px] text-slate-400">
            Risk Actions Audited: {summary?.counts?.risk_actions ?? 0}
          </div>
        </div>
      </div>

      {/* Token Utility & Protocol Revenue Economics Hub */}
      {tokenUtil && (
        <div className="obsidian-card rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-bold text-white">
                <Coins className="size-4 text-emerald-400" />
                DenPay Tokenomics &amp; Dual-Fee Protocol Economics
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                {tokenUtil.protocol_economics?.revenue_model}
              </p>
            </div>
            <div className="flex gap-2 font-mono text-[11px]">
              <span className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-300">
                Terminal Fee: {tokenUtil.protocol_economics?.terminal_total_fee_pct}%
              </span>
              <span className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-sky-300">
                Card Load Fee: {tokenUtil.protocol_economics?.card_topup_partner_fee_range_pct}
              </span>
            </div>
          </div>

          <div className="mt-4 grid gap-3 md:grid-cols-3">
            {(tokenUtil.tiers || []).map((tier: any) => (
              <div
                key={tier.id}
                className="rounded-xl border border-[#192330] bg-[#070a0f] p-4"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-white">{tier.name}</span>
                  <span className="font-mono text-[10px] text-emerald-300">
                    {tier.min_tokens === 0
                      ? 'FREE'
                      : `${Number(tier.min_tokens).toLocaleString()}+ tokens`}
                  </span>
                </div>
                <ul className="mt-2.5 space-y-1 text-[11px] text-slate-400">
                  {(tier.perks || []).map((pk: string, idx: number) => (
                    <li key={idx}>• {pk}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Webhook Audit Log & Live SSE */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="obsidian-card rounded-2xl p-5 lg:col-span-7">
          <h2 className="flex items-center gap-2 text-sm font-bold text-white">
            <Database className="size-4 text-emerald-400" />
            Persisted Webhook Audit Trail (PostgreSQL ACID)
          </h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left font-mono text-xs">
              <thead className="border-b border-[#1b2431] text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="pb-2">Event ID</th>
                  <th className="pb-2">Type</th>
                  <th className="pb-2">HMAC-SHA256</th>
                  <th className="pb-2">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#141c27]">
                {(summary?.recent_webhooks || []).length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-500">
                      No webhooks recorded yet.
                    </td>
                  </tr>
                ) : (
                  summary.recent_webhooks.map((w: any) => (
                    <tr key={w.event_id}>
                      <td className="py-2 text-slate-300">{w.event_id.slice(0, 16)}…</td>
                      <td className="py-2 text-emerald-300">{w.event_type}</td>
                      <td className="py-2">
                        <span className="inline-flex items-center gap-1 text-emerald-400">
                          <CheckCircle2 className="size-3" />
                          {w.signature_valid ? 'VERIFIED' : 'UNSIGNED'}
                        </span>
                      </td>
                      <td className="py-2 text-slate-500">
                        {new Date(w.received_at).toLocaleTimeString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="obsidian-card rounded-2xl p-5 lg:col-span-5">
          <h2 className="flex items-center gap-2 text-sm font-bold text-white">
            <Activity className="size-4 text-emerald-400" />
            Live Stream ({telemetryEvents.length}) &amp; Partner Ledger (
            {ledger?.ledger?.data?.length ?? 0})
          </h2>
          <div className="mt-3 max-h-[340px] space-y-2 overflow-y-auto font-mono text-[11px]">
            {telemetryEvents.length === 0 ? (
              <div className="text-slate-500">Waiting for live SSE events...</div>
            ) : (
              telemetryEvents.map((e) => (
                <div key={e.id} className="rounded-xl border border-[#192330] bg-[#070a0f] p-2.5">
                  <div className="font-bold text-emerald-300">
                    [{e.category}] {e.title}
                  </div>
                  <div className="mt-0.5 text-slate-300">{e.detail}</div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
