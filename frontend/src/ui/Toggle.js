import React from 'react';

export default function Toggle({ checked, onChange, label, labelledBy, disabled = false }) {
  return (
    <button
      type="button"
      role="switch"
      className="rh-toggle"
      aria-checked={checked ? 'true' : 'false'}
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  );
}
