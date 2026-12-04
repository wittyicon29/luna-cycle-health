import React from 'react';
import './tokens.css';
import { useLanguage } from '../i18n';
import { useTheme } from './theme';

// The root of every Rhythm screen. All new tokens and rh- classes apply only inside it, so screens that are
// not wrapped yet keep the old look. `theme` forces a theme (the gallery shows both side by side).
export default function RhythmRoot({ children, aura = 'top', theme, className }) {
  const lang = useLanguage();
  const resolved = useTheme();
  return (
    <div className={`rh${className ? ` ${className}` : ''}`} data-theme={theme || resolved} data-lang={lang === 'hi' ? 'hi' : 'en'}>
      {aura !== 'none' && <div className={`rh-aura${aura === 'full' ? ' rh-aura--full' : ''}`} aria-hidden="true" />}
      {children}
    </div>
  );
}
