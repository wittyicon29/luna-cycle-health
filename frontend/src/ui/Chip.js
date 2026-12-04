import React from 'react';

export default function Chip({ selected = false, onClick, children, ...rest }) {
  return (
    <button type="button" className="rh-chip" aria-pressed={selected ? 'true' : 'false'} onClick={onClick} {...rest}>
      {children}
    </button>
  );
}
