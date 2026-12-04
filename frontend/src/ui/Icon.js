import React from 'react';

// Line icons drawn for Luna on a 24 grid: round caps and joins, stroke only, colour from the text colour.
const PATHS = {
  today: <path d="M5 15v-3M9.5 18V8M14.5 16V6M19 14v-3" />,
  calendar: <><rect x="4" y="5.5" width="16" height="14.5" rx="4.5" /><path d="M8.5 3.5V7M15.5 3.5V7M4 10.5h16" /></>,
  spark: <path d="M12 4c.6 4.4 3.6 7.4 8 8-4.4.6-7.4 3.6-8 8-.6-4.4-3.6-7.4-8-8 4.4-.6 7.4-3.6 8-8Z" />,
  chat: <path d="M12 4.5c4.7 0 8 3 8 6.8s-3.3 6.7-8 6.7c-.9 0-1.8-.1-2.6-.3L5.5 19.5l.9-3.3C4.9 15 4 13.3 4 11.3c0-3.8 3.3-6.8 8-6.8Z" />,
  lock: <><rect x="5.5" y="10.5" width="13" height="9.5" rx="3.2" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></>,
  close: <path d="M7 7l10 10M17 7L7 17" />,
  plus: <path d="M12 5.5v13M5.5 12h13" />,
  arrow: <path d="M6 12h12M13 7l5 5-5 5" />,
  back: <path d="M14.5 6l-6 6 6 6" />,
  chevron: <path d="M9.5 6l6 6-6 6" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  alert: <><circle cx="12" cy="12" r="8.5" /><path d="M12 8v5M12 16.5v.2" /></>,
  offline: <path d="M4 9c4.5-4 11.5-4 16 0M7 12.5c3-2.5 7-2.5 10 0M10 16c1.2-1 2.8-1 4 0M4 4l16 16" />,
  download: <path d="M12 4v10M8 10.5l4 4 4-4M5 19.5h14" />,
  eye: <><path d="M3.5 12s3-6 8.5-6 8.5 6 8.5 6-3 6-8.5 6-8.5-6-8.5-6Z" /><circle cx="12" cy="12" r="2.6" /></>,
};

export const ICON_NAMES = Object.keys(PATHS);

export default function Icon({ name, size = 24, stroke = 1.9 }) {
  if (!Object.prototype.hasOwnProperty.call(PATHS, name)) return null;
  return (
    <svg className="rh-icon" width={size} height={size} viewBox="0 0 24 24" strokeWidth={stroke} aria-hidden="true" focusable="false">
      {PATHS[name]}
    </svg>
  );
}
