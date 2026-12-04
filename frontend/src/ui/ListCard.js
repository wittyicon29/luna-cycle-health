import React from 'react';
import GlassCard from './GlassCard';
import Icon from './Icon';

export default function ListCard({ children, className }) {
  return <GlassCard as="div" className={['rh-list', className].filter(Boolean).join(' ')}>{children}</GlassCard>;
}

// A row is a button when it leads somewhere (onClick), plain otherwise. `end` holds a control such as a Toggle.
export function ListRow({ label, sub, value, chevron = false, end, onClick }) {
  const body = (
    <>
      <span className="rh-row-main">
        {label}
        {sub && <span className="rh-row-sub">{sub}</span>}
      </span>
      {(value || chevron || end) && (
        <span className="rh-row-end">
          {value}
          {end}
          {chevron && <Icon name="chevron" size={16} stroke={2} />}
        </span>
      )}
    </>
  );
  if (onClick) return <button type="button" className="rh-row" onClick={onClick}>{body}</button>;
  return <div className="rh-row">{body}</div>;
}
