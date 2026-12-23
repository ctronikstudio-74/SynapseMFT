import React from 'react';

export function Gauge({ label, value, max, unit }: { label: string; value: number; max: number; unit?: string }) {
  const pct = Math.max(0, Math.min(1, max <= 0 ? 0 : value / max));
  const angle = -120 + pct * 240;
  const rad = (angle * Math.PI) / 180;
  const x = 70 + Math.cos(rad) * 46;
  const y = 78 + Math.sin(rad) * 46;
  const tone = pct > 0.85 ? '#b91c1c' : pct > 0.6 ? '#b45309' : '#047857';
  return (
    <div className="instrument">
      <svg viewBox="0 0 140 110" className="gauge">
        <path d="M22 86 A48 48 0 1 1 118 86" fill="none" stroke="#dbe3f0" strokeWidth="10" strokeLinecap="round" />
        <path d="M22 86 A48 48 0 1 1 118 86" fill="none" stroke={tone} strokeWidth="10" strokeLinecap="round"
          strokeDasharray={`${pct * 150} 150`} />
        <line x1="70" y1="78" x2={x} y2={y} stroke="#0f172a" strokeWidth="3" />
        <circle cx="70" cy="78" r="5" fill="#1d4ed8" />
        <text x="70" y="104" textAnchor="middle" fontSize="12" fill="#0f172a">{value}{unit || ''}</text>
      </svg>
      <span>{label}</span>
    </div>
  );
}

export function VuMeter({ label, value, max }: { label: string; value: number; max: number }) {
  const pct = Math.max(0, Math.min(1, max <= 0 ? 0 : value / max));
  return (
    <div className="instrument vu">
      <div className="vu-scale">
        {Array.from({ length: 12 }).map((_, i) => (
          <i key={i} className={i / 12 < pct ? (i > 9 ? 'hot' : i > 6 ? 'warm' : 'ok') : ''} />
        ))}
      </div>
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

export function SparkBars({ label, values }: { label: string; values: number[] }) {
  const max = Math.max(1, ...values);
  return (
    <div className="instrument spark">
      <div className="spark-bars">
        {values.map((v, i) => <b key={i} style={{ height: `${(v / max) * 100}%` }} />)}
      </div>
      <span>{label}</span>
    </div>
  );
}

export function Potentiometer({ label, value }: { label: string; value: number }) {
  const angle = -135 + Math.max(0, Math.min(100, value)) * 2.7;
  return (
    <div className="instrument">
      <div className="pot" style={{ transform: `rotate(${angle}deg)` }} />
      <strong>{value}%</strong>
      <span>{label}</span>
    </div>
  );
}

export function TopIcon({ glyph, label, value, tone }: { glyph: string; label: string; value: string | number; tone?: string }) {
  return (
    <div className={`top-icon ${tone || ''}`} title={label}>
      <b>{glyph}</b>
      <span>{value}</span>
    </div>
  );
}
