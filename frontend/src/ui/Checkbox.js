import React from 'react';
import Icon from './Icon';

export default function Checkbox({ checked, onChange, children }) {
  return (
    <label className="rh-check">
      <input type="checkbox" className="rh-check-input" checked={!!checked} onChange={e => onChange(e.target.checked)} />
      <span className="rh-check-box"><Icon name="check" size={14} stroke={2.6} /></span>
      <span>{children}</span>
    </label>
  );
}
