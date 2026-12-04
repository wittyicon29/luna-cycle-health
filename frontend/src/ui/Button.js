import React from 'react';
import Icon from './Icon';

const VARIANTS = ['primary', 'secondary', 'text', 'danger'];

export default function Button({ variant = 'primary', wide = false, icon, children, type = 'button', className, ...rest }) {
  const v = VARIANTS.includes(variant) ? variant : 'primary';
  const cls = ['rh-btn', `rh-btn--${v}`, wide && 'rh-btn--wide', className].filter(Boolean).join(' ');
  return (
    <button type={type} className={cls} {...rest}>
      {icon && <Icon name={icon} size={18} stroke={2.2} />}
      {children}
    </button>
  );
}
