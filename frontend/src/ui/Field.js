import React, { useId, useState } from 'react';
import { t, useLanguage } from '../i18n';

export default function Field({ label, value, onChange, type = 'text', hint, error, placeholder, readOnly, ...inputProps }) {
  useLanguage();
  const id = useId();
  const [shown, setShown] = useState(false);
  const password = type === 'password';
  const noteId = error ? `${id}-err` : hint ? `${id}-hint` : undefined;
  return (
    <div className="rh-field">
      <label className="rh-field-label" htmlFor={id}>{label}</label>
      <div className={`rh-field-box${error ? ' rh-field-box--error' : ''}`}>
        <input
          id={id}
          className="rh-field-input"
          type={password && shown ? 'text' : type}
          value={value}
          placeholder={placeholder}
          readOnly={readOnly}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={noteId}
          onChange={e => onChange(e.target.value)}
          {...inputProps}
        />
        {password && (
          <button type="button" className="rh-field-toggle" aria-pressed={shown ? 'true' : 'false'} onClick={() => setShown(s => !s)}>
            {shown ? t('Hide') : t('Show')}
          </button>
        )}
      </div>
      {error
        ? <p className="rh-field-error" id={`${id}-err`} role="alert">{error}</p>
        : hint && <p className="rh-field-hint" id={`${id}-hint`}>{hint}</p>}
    </div>
  );
}
