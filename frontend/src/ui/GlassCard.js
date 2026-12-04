import React from 'react';

export default function GlassCard({ as: Tag = 'section', pad = false, className, children, ...rest }) {
  const cls = ['rh-card', pad && 'rh-card--pad', className].filter(Boolean).join(' ');
  return <Tag className={cls} {...rest}>{children}</Tag>;
}
