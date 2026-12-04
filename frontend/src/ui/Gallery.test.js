import React from 'react';
import { render, screen, fireEvent, within, act } from '@testing-library/react';
import Gallery from './Gallery';
import { setLanguage } from '../i18n';

afterEach(() => { act(() => { setLanguage('en'); }); });

test('shows every component in a light and a dark pane', () => {
  const { container } = render(<Gallery />);
  const panes = container.querySelectorAll('.rh');
  expect(panes).toHaveLength(2);
  expect(panes[0]).toHaveAttribute('data-theme', 'light');
  expect(panes[1]).toHaveAttribute('data-theme', 'dark');
  for (const pane of panes) {
    const q = within(pane);
    expect(q.getByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(q.getByRole('button', { name: 'Log period' })).toBeInTheDocument();
    expect(q.getByRole('status')).toBeInTheDocument();
    expect(q.getAllByRole('alert').length).toBeGreaterThanOrEqual(1);
    expect(q.getByRole('switch')).toBeInTheDocument();
    expect(q.getByRole('checkbox')).toBeInTheDocument();
    expect(q.getByRole('radiogroup')).toBeInTheDocument();
    expect(q.getByLabelText('Password')).toBeInTheDocument();
    expect(q.getByRole('group', { name: 'Sleep' })).toBeInTheDocument();
    expect(pane.querySelectorAll('.rh-chip').length).toBeGreaterThanOrEqual(3);
    expect(pane.querySelectorAll('.rh-row').length).toBeGreaterThanOrEqual(3);
  }
});

test('the controls are live and the sheet opens and closes', () => {
  const { container } = render(<Gallery />);
  const light = within(container.querySelectorAll('.rh')[0]);
  const sw = light.getByRole('switch');
  const before = sw.getAttribute('aria-checked');
  fireEvent.click(sw);
  expect(sw.getAttribute('aria-checked')).not.toBe(before);
  fireEvent.click(light.getByRole('button', { name: 'Open sheet' }));
  expect(screen.getByRole('dialog', { name: 'When did your period start?' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('the language buttons switch the panes to Hindi and back', () => {
  const { container } = render(<Gallery />);
  fireEvent.click(screen.getAllByRole('button', { name: 'हिन्दी' })[0]);
  expect(container.querySelectorAll('.rh[data-lang="hi"]')).toHaveLength(2);
  fireEvent.click(screen.getAllByRole('button', { name: 'English' })[0]);
  expect(container.querySelectorAll('.rh[data-lang="en"]')).toHaveLength(2);
});
