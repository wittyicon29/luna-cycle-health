import React from 'react';
import Icon from './Icon';

// neutral: something to know (offline). warn: something went wrong or is blocked. Text stays ink-coloured;
// the coral tint is the panel, never the words.
export default function Banner({ tone = 'neutral', icon = 'alert', title, children }) {
  const warn = tone === 'warn';
  return (
    <div className={`rh-banner${warn ? ' rh-banner--warn' : ''}`} role={warn ? 'alert' : 'status'}>
      <Icon name={icon} size={20} />
      <span>
        {title && <span className="rh-banner-title">{title}</span>}
        {children}
      </span>
    </div>
  );
}
