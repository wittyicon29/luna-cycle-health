import React from 'react';
import { t, useLanguage } from '../i18n';

export default function Stepper({ label, value, onChange, min = 0, max = 99, step = 1, format }) {
  useLanguage();
  const clamp = n => Math.min(max, Math.max(min, n));
  return (
    <span className="rh-stepper" role="group" aria-label={label}>
      <button type="button" className="rh-stepper-btn" aria-label={t('Less')} disabled={value <= min} onClick={() => onChange(clamp(value - step))}>−</button>
      <span className="rh-stepper-value" aria-live="polite">{format ? format(value) : String(value)}</span>
      <button type="button" className="rh-stepper-btn" aria-label={t('More')} disabled={value >= max} onClick={() => onChange(clamp(value + step))}>+</button>
    </span>
  );
}
