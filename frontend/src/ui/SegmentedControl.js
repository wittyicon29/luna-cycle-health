import React, { useRef } from 'react';

// A single-choice row. Radio-group semantics: one tab stop, arrow keys move and choose.
export default function SegmentedControl({ label, options, value, onChange }) {
  const refs = useRef([]);
  const onKeyDown = (e, index) => {
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    const next = (index + delta + options.length) % options.length;
    onChange(options[next].value);
    if (refs.current[next]) refs.current[next].focus();
  };
  return (
    <div className="rh-seg" role="radiogroup" aria-label={label}>
      {options.map((opt, i) => {
        const on = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={el => { refs.current[i] = el; }}
            type="button"
            role="radio"
            className="rh-seg-item"
            aria-checked={on ? 'true' : 'false'}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(opt.value)}
            onKeyDown={e => onKeyDown(e, i)}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
