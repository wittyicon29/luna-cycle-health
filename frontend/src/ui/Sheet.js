import React, { useEffect, useId, useRef } from 'react';
import { t, useLanguage } from '../i18n';
import Icon from './Icon';

const FOCUSABLE = 'a[href], button, input, textarea, select, summary, [tabindex]';

// A floating bottom sheet. Mounting it opens it: focus moves to the panel, Tab stays inside, Escape and a tap on
// the scrim close it, the page behind does not scroll, and focus returns to whatever opened it.
export default function Sheet({ title, subtitle, onClose, children, footer, full = false, hideClose = false }) {
  useLanguage();
  const titleId = useId();
  const panelRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const opener = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    if (panelRef.current) panelRef.current.focus();
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); closeRef.current(); } };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      if (opener && opener !== document.body && opener.focus && document.contains(opener)) opener.focus();
    };
  }, []);

  const trapTab = e => {
    if (e.key !== 'Tab' || !panelRef.current) return;
    const nodes = Array.from(panelRef.current.querySelectorAll(FOCUSABLE))
      .filter(n => !n.disabled && n.getAttribute('tabindex') !== '-1');
    if (!nodes.length) { e.preventDefault(); return; }
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const active = document.activeElement;
    const outside = !panelRef.current.contains(active) || active === panelRef.current;
    if (e.shiftKey && (active === first || outside)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (active === last || outside)) { e.preventDefault(); first.focus(); }
  };

  return (
    <div className="rh-scrim" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        ref={panelRef}
        className={`rh-sheet${full ? ' rh-sheet--full' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={trapTab}
      >
        <span className="rh-sheet-grab" aria-hidden="true" />
        <div className="rh-sheet-head">
          <div>
            <h2 className="rh-h2" id={titleId}>{title}</h2>
            {subtitle && <p className="rh-sheet-sub">{subtitle}</p>}
          </div>
          {!hideClose && (
            <button type="button" className="rh-sheet-close" aria-label={t('Close')} onClick={onClose}>
              <Icon name="close" size={18} stroke={2} />
            </button>
          )}
        </div>
        <div className="rh-sheet-body">{children}</div>
        {footer && <div className="rh-sheet-foot">{footer}</div>}
      </div>
    </div>
  );
}
