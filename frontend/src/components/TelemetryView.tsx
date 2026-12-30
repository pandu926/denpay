import React, { useEffect, useState } from 'react';
import { Activity, CheckCircle2, Database, RefreshCw, ShieldCheck } from 'lucide-react';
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
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<any>('/api/telemetry/summary');
      setSummary(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-5">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-bold text-white">
            <ShieldCheck className="size-5 text-emerald-400" />
            Glass Box Production Telemetry &amp; Audit Proof
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Real-time HMAC-SHA256 webhook audit, PostgreSQL 17 ACID reconciliation, and Alchemy
            Solana Mainnet RPC status.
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
        <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-4">
          <div className="text-[10px] uppercase text-slate-500">Solana Mainnet Slot</div>
          <div className="mt-1 text-xl font-bold text-emerald-300">
            {summary?.solana_mainnet?.slot?.toLocaleString() ?? '—'}
          </div>
          <div className="mt-1 text-[10px] text-slate-400">
            RPC: {summary?.solana_mainnet?.rpc || 'alchemy_primary'}
          </div>
        </div>
        <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-4">
          <div className="text-[10px] uppercase text-slate-500">Vibed API Balance</div>
          <div className="mt-1 text-xl font-bold text-white">
            ${Number(summary?.vibed_api_balance?.balance_usd ?? 0).toFixed(2)}
          </div>
          <div className="mt-1 text-[10px] text-slate-400">
            Mode: {summary?.vibed_mode || publicConfig?.vibed_mode || 'sandbox'}
          </div>
        </div>
        <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-4">
          <div className="text-[10px] uppercase text-slate-500">Tracked Virtual Cards</div>
          <div className="mt-1 text-xl font-bold text-white">
            {summary?.counts?.virtual_cards ?? 0}
          </div>
          <div className="mt-1 text-[10px] text-slate-400">
            Cross-Chain Intents: {summary?.counts?.cross_chain_intents ?? 0}
          </div>
        </div>
        <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-4">
          <div className="text-[10px] uppercase text-slate-500">Risk Actions Audited</div>
          <div className="mt-1 text-xl font-bold text-white">
            {summary?.counts?.risk_actions ?? 0}
          </div>
          <div className="mt-1 text-[10px] text-slate-400">
            Webhook HMAC:{' '}
            {publicConfig?.webhook_secret_configured ? 'ENFORCED' : 'PENDING SECRET'}
          </div>
        </div>
      </div>

      {/* Webhook Audit Log & Live SSE */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-5 lg:col-span-7">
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
                  <th className="pb-2">HMAC</th>
                  <th className="pb-2">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#141c27]">
                {(summary?.recent_webhooks || []).length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-500">
                      No Vibed webhooks recorded yet. Press "Send test event" in
                      vibed.cards/developers to verify live HMAC delivery.
                    </td>
                  </tr>
                ) : (
                  summary.recent_webhooks.map((w: any) => (
                    <tr key={w.event_id}>
                      <td className="py-2 text-slate-300">{w.event_id.slice(0, 14)}…</td>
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

        <div className="rounded-2xl border border-[#1a222d] bg-[#0b0f15] p-5 lg:col-span-5">
          <h2 className="flex items-center gap-2 text-sm font-bold text-white">
            <Activity className="size-4 text-emerald-400" />
            Live Stream Events ({telemetryEvents.length})
          </h2>
          <div className="mt-3 max-h-[340px] space-y-2 overflow-y-auto font-mono text-[11px]">
            {telemetryEvents.length === 0 ? (
              <div className="text-slate-500">Waiting for live events...</div>
            ) : (
              telemetryEvents.map((e) => (
                <div key={e.id} className="rounded-xl border border-[#192330] bg-[#070a10] p-2.5">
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
