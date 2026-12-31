import { Brand } from './Navbar';
import { Snowflake } from 'lucide-react';

export function VirtualCard({ card, revealed }: { card?: any; revealed?: any }) {
  return (
    <div className={'paycard' + (card?.frozen ? ' frozen' : '')}>
      <svg
        className="engraving"
        viewBox="0 0 360 218"
        preserveAspectRatio="none"
        fill="none"
        aria-hidden="true"
      >
        {Array.from({ length: 92 }, (_, i) => (
          <path
            key={i}
            d={`M${-80 + i * 4} 260 C${110 + i * 3} ${60 + i * 2} ${150 + i * 2} ${330 - i * 4} ${275 + i * 2} -45`}
            stroke="#172a05"
            strokeWidth=".75"
          />
        ))}
      </svg>
      <div className="row">
        <Brand />
        {card?.frozen ? <Snowflake size={20} /> : <span>{card ? 'Virtual' : 'Preview'}</span>}
      </div>
      <svg width="13%" viewBox="0 0 44 34" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="gold">
            <stop stopColor="#c5b88d" />
            <stop offset=".45" stopColor="#fff8d8" />
            <stop offset="1" stopColor="#d0bc7f" />
          </linearGradient>
        </defs>
        <rect x=".5" y=".5" width="43" height="33" rx="6" fill="url(#gold)" stroke="#a39768" />
        <path
          stroke="#998753"
          d="M0 11h13l5-5V0M0 23h13l5 5v6M44 11H31l-5-5V0M44 23H31l-5 5v6M13 11v12M31 11v12M18 6h8M18 28h8"
        />
      </svg>
      <div className="digits">
        {revealed?.number
          ? revealed.number.replace(/(.{4})/g, '$1 ')
          : '••••  ••••  ••••  ' + (card?.last4 || '••••')}
      </div>
      {revealed && (
        <div>
          Exp {revealed.expiry || '—'} &nbsp; CVV {revealed.cvv || '—'}
        </div>
      )}
    </div>
  );
}
