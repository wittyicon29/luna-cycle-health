import fs from 'fs';
import path from 'path';
import React from 'react';
import { render, act } from '@testing-library/react';
import { THEME_KEY, THEMES, getThemePref, setThemePref, resolveTheme } from './theme';
import RhythmRoot from './RhythmRoot';
import { setLanguage } from '../i18n';

const CSS = fs.readFileSync(path.join(__dirname, 'tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function block(selector) {
  const at = CSS.indexOf(`${selector}{`);
  if (at < 0) throw new Error(`no block for ${selector}`);
  return CSS.slice(at + selector.length + 1, CSS.indexOf('}', at));
}
function token(selector, name) {
  const m = block(selector).match(new RegExp(`${name}:\\s*([^;]+);`));
  if (!m) throw new Error(`no ${name} in ${selector}`);
  return m[1].trim();
}
const lum = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('tokens.css', () => {
  const LIGHT = '.rh';
  const DARK = '.rh[data-theme="dark"]';

  test('carries the exact palette from the spec', () => {
    expect(token(LIGHT, '--bg')).toBe('#F5F6F2');
    expect(token(LIGHT, '--ink')).toBe('#14181A');
    expect(token(LIGHT, '--ink2')).toBe('#566067');
    expect(token(LIGHT, '--a1')).toBe('#3FD0B0');
    expect(token(LIGHT, '--a2')).toBe('#48B4E8');
    expect(token(LIGHT, '--coral')).toBe('#F0644D');
    expect(token(LIGHT, '--bar')).toBe('#2E8C84');
    expect(token(DARK, '--bg')).toBe('#0C1012');
    expect(token(DARK, '--ink')).toBe('#F2F5F3');
    expect(token(DARK, '--ink2')).toBe('#9DAAB0');
    expect(token(DARK, '--coral')).toBe('#FF7C66');
    expect(token(DARK, '--bar')).toBe('#7FDDCB');
  });

  test.each([[LIGHT], [DARK]])('text contrast passes WCAG AA in %s', sel => {
    expect(contrast(token(sel, '--ink'), token(sel, '--bg'))).toBeGreaterThanOrEqual(7);
    expect(contrast(token(sel, '--ink2'), token(sel, '--bg'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token(sel, '--on'), token(sel, '--btn'))).toBeGreaterThanOrEqual(7);
    // danger button: dark ink on the coral fill (white on coral fails AA)
    expect(contrast('#14181A', token(sel, '--coral'))).toBeGreaterThanOrEqual(4.5);
  });

  test('dark defines every token light defines', () => {
    const names = sel => [...block(sel).matchAll(/(--[\w-]+):/g)].map(m => m[1]).sort();
    expect(names(LIGHT).length).toBe(20);
    expect(names(DARK)).toEqual(names(LIGHT));
  });

  test('every rule is scoped under .rh, so the old UI is untouched', () => {
    const selectors = CSS.replace(/@media[^{]*\{/g, '').split('}')
      .map(chunk => chunk.split('{')[0].trim()).filter(Boolean)
      .flatMap(sel => sel.split(',').map(s => s.trim()));
    const stray = selectors.filter(sel => !/^\.rh(?![\w])|^\.rh-/.test(sel) && !/^(from|to|\d+%)$/.test(sel) && !sel.startsWith('@keyframes'));
    expect(stray).toEqual([]);
  });

  test('uses no blur and names fonts in single quotes', () => {
    expect(CSS).not.toMatch(/backdrop-filter|blur\(/);
    expect(CSS).not.toMatch(/font-family\s*:\s*"/);
    expect(CSS).toMatch(/font-family:\s*'Bricolage Grotesque',\s*'Anek Devanagari'/);
    expect(CSS).toMatch(/font-family:\s*'Anek Devanagari',\s*'Bricolage Grotesque'/);
    expect(CSS).not.toMatch(/@font-face/);
  });

  test('honours reduced motion', () => {
    expect(fs.readFileSync(path.join(__dirname, 'tokens.css'), 'utf8')).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
  });
});

describe('theme preference', () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { jest.restoreAllMocks(); setThemePref('system'); }); // a successful save clears any in-memory fallback

  test('defaults to system and resolves from the system setting', () => {
    expect(THEMES).toEqual(['system', 'light', 'dark']);
    expect(getThemePref()).toBe('system');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('nonsense', true)).toBe('dark');
  });

  test('stores a valid choice and rejects anything else', () => {
    expect(setThemePref('dark')).toBe(true);
    expect(localStorage.getItem(THEME_KEY)).toBe('dark');
    expect(getThemePref()).toBe('dark');
    expect(setThemePref('sepia')).toBe(false);
    expect(getThemePref()).toBe('dark');
    localStorage.setItem(THEME_KEY, 'garbage');
    expect(getThemePref()).toBe('system');
  });

  test('survives storage that throws', () => {
    const spy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    const set = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    expect(getThemePref()).toBe('system');
    expect(setThemePref('dark')).toBe(true);
    spy.mockRestore(); set.mockRestore();
  });
});

describe('theme preference when storage fails', () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { jest.restoreAllMocks(); setThemePref('system'); });

  test('keeps the choice when both reading and writing throw', () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    expect(setThemePref('dark')).toBe(true);
    expect(getThemePref()).toBe('dark');
  });

  test('keeps the choice when only writing throws', () => {
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    expect(setThemePref('dark')).toBe(true);
    expect(getThemePref()).toBe('dark');
  });

  test('once storage works again, the stored value wins', () => {
    const set = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    setThemePref('dark');
    set.mockRestore();
    expect(setThemePref('light')).toBe(true);
    expect(localStorage.getItem(THEME_KEY)).toBe('light');
    localStorage.setItem(THEME_KEY, 'dark');
    expect(getThemePref()).toBe('dark');
  });
});

describe('RhythmRoot', () => {
  afterEach(() => { act(() => { setLanguage('en'); }); localStorage.clear(); });

  test('renders the scoped root in light when matchMedia is missing (jsdom)', () => {
    expect(window.matchMedia).toBeUndefined();
    const { container } = render(<RhythmRoot><p>hello</p></RhythmRoot>);
    const root = container.firstChild;
    expect(root).toHaveClass('rh');
    expect(root).toHaveAttribute('data-theme', 'light');
    expect(root).toHaveAttribute('data-lang', 'en');
    expect(root.querySelector('.rh-aura')).toHaveAttribute('aria-hidden', 'true');
    expect(root).toHaveTextContent('hello');
  });

  test('follows the stored preference and updates when it changes', () => {
    setThemePref('dark');
    const { container } = render(<RhythmRoot aura="none"><span /></RhythmRoot>);
    expect(container.firstChild).toHaveAttribute('data-theme', 'dark');
    expect(container.querySelector('.rh-aura')).toBeNull();
    act(() => { setThemePref('light'); });
    expect(container.firstChild).toHaveAttribute('data-theme', 'light');
  });

  test('a forced theme wins, the full aura gets its modifier, Hindi is marked', () => {
    setThemePref('light');
    act(() => { setLanguage('hi'); });
    const { container } = render(<RhythmRoot theme="dark" aura="full" className="x"><span /></RhythmRoot>);
    expect(container.firstChild).toHaveAttribute('data-theme', 'dark');
    expect(container.firstChild).toHaveAttribute('data-lang', 'hi');
    expect(container.firstChild).toHaveClass('rh', 'x');
    expect(container.querySelector('.rh-aura')).toHaveClass('rh-aura--full');
  });

  test('follows the system setting when matchMedia exists', () => {
    const listeners = new Set();
    const mq = { matches: true, addEventListener: (_e, fn) => listeners.add(fn), removeEventListener: (_e, fn) => listeners.delete(fn) };
    window.matchMedia = jest.fn(() => mq);
    try {
      const { container } = render(<RhythmRoot><span /></RhythmRoot>);
      expect(container.firstChild).toHaveAttribute('data-theme', 'dark');
      act(() => { mq.matches = false; listeners.forEach(fn => fn()); });
      expect(container.firstChild).toHaveAttribute('data-theme', 'light');
    } finally { delete window.matchMedia; }
  });
});
