import { useSyncExternalStore } from 'react';

// Theme preference for the Rhythm UI. 'system' follows the phone; 'light' and 'dark' are the user's own choice.
export const THEME_KEY = 'luna_theme';
export const THEMES = ['system', 'light', 'dark'];

const listeners = new Set();
let memory = null; // the choice kept in memory when storage cannot save it
let memoryActive = false; // true after a failed save, so the choice still lasts for the session

export function getThemePref() {
  if (memoryActive && THEMES.includes(memory)) return memory;
  try {
    const stored = localStorage.getItem(THEME_KEY);
    return THEMES.includes(stored) ? stored : 'system';
  } catch (e) { /* storage unavailable: fall back to the in-memory choice */ }
  return THEMES.includes(memory) ? memory : 'system';
}

export function setThemePref(pref) {
  if (!THEMES.includes(pref)) return false;
  memory = pref;
  try {
    localStorage.setItem(THEME_KEY, pref);
    memoryActive = false;
  } catch (e) { memoryActive = true; /* storage unavailable */ }
  listeners.forEach(fn => fn());
  return true;
}

export const resolveTheme = (pref, systemDark) => {
  if (pref === 'light' || pref === 'dark') return pref;
  return systemDark ? 'dark' : 'light';
};

const systemQuery = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-color-scheme: dark)') : null);

function subscribe(listener) {
  listeners.add(listener);
  const mq = systemQuery();
  if (mq && mq.addEventListener) mq.addEventListener('change', listener);
  return () => {
    listeners.delete(listener);
    if (mq && mq.removeEventListener) mq.removeEventListener('change', listener);
  };
}

const snapshot = () => {
  const mq = systemQuery();
  return resolveTheme(getThemePref(), !!(mq && mq.matches));
};

export const useTheme = () => useSyncExternalStore(subscribe, snapshot, () => 'light');
