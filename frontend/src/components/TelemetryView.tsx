import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { PublicConfig, TelemetryEvent, apiRequest } from '../lib/api';

export function TelemetryView({
  telemetryEvents,
  publicConfig,
}: {
  telemetryEvents: TelemetryEvent[];
  publicConfig: PublicConfig | null;
}) {
  const [info, setInfo] = useState<any>();
  const [summary, setSummary] = useState<any>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  async function load() {
    setPending(true);
    setError(false);
    try {
      setSummary(await apiRequest('/api/telemetry/summary'));
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }
  useEffect(() => {
    load();
    apiRequest('/api/token/utility')
      .then(setInfo)
      .catch(() => {});
  }, []);
  const events = summary?.recent_webhooks || [];
  const time = (stamp: string) => new Date(stamp).toLocaleTimeString();
  return (
    <div className="space-y-5">
      <div className="row">
        <h2 className="text-lg font-medium">Service details</h2>
        <button className="btn" onClick={load} disabled={pending}>
          <RefreshCw size={15} className={pending ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>
      {error && <p role="alert">Could not refresh service data.</p>}
      <div className="grid gap-4 md:grid-cols-3">
        {[
          ['Card environment', publicConfig?.vibed_mode],
          ['Solana slot', summary?.solana_mainnet?.slot?.toLocaleString()],
          [
            'Webhook signing',
            publicConfig
              ? publicConfig.webhook_secret_configured
                ? 'Configured'
                : 'Unconfigured'
              : null,
          ],
        ].map(([label, value]) => (
          <section className="panel" key={label}>
            <small>{label}</small>
            <div className="mt-2 text-xl capitalize">{value || '—'}</div>
          </section>
        ))}
      </div>
      <section className="panel statusList">
        <h2>Recent webhooks</h2>
        <div>
          <table className="w-full mt-4 text-left">
            <thead>
              <tr>
                <th>Reference</th>
                <th>Event</th>
                <th>Signature</th>
                <th>Received</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {events.map((w: any) => (
                <tr key={w.event_id}>
                  <td>{w.event_id.slice(0, 12)}…</td>
                  <td>{w.event_type}</td>
                  <td className={w.signature_valid ? 'text-emerald-300' : 'text-amber-300'}>
                    {w.signature_valid ? 'Verified' : 'Unverified'}
                  </td>
                  <td>{new Date(w.received_at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!events.length && <small>{pending ? 'Loading…' : 'No events to display'}</small>}
      </section>
      <section className="panel">
        <h2>System activity</h2>
        {!telemetryEvents.length && <small className="mt-4">No updates in this session.</small>}
        {telemetryEvents.map((e) => (
          <div key={e.id} className="row border-b border-white/10 py-4 text-sm gap-4">
            <span>{e.category.replaceAll('_', ' ')}</span>
            <small>
              {e.latency_ms != null ? e.latency_ms + ' ms · ' : ''}
              {time(e.timestamp)}
            </small>
          </div>
        ))}
      </section>
      {info && (
        <details className="panel inspect">
          <summary>Fees and planned membership tiers</summary>
          <p>
            Trading fee {info.protocol_economics?.terminal_total_fee_pct}% · Card top-up{' '}
            {info.protocol_economics?.card_topup_partner_fee_range_pct}
          </p>
          {info.tiers?.map((t: any) => (
            <div key={t.id} className="row py-2 border-t border-white/10">
              <span>{t.name}</span>
              <span>
                {t.min_tokens ? Number(t.min_tokens).toLocaleString() + ' tokens' : 'No minimum'}
              </span>
            </div>
          ))}
        </details>
      )}
    </div>
  );
}
