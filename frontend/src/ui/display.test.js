import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import Icon, { ICON_NAMES } from './Icon';
import GlassCard from './GlassCard';
import Button from './Button';
import Banner from './Banner';
import Chip from './Chip';
import ListCard, { ListRow } from './ListCard';

describe('Icon', () => {
  test.each(ICON_NAMES)('%s renders a hidden 24-grid line icon', name => {
    const { container } = render(<Icon name={name} />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveClass('rh-icon');
    expect(svg).toHaveAttribute('viewBox', '0 0 24 24');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('focusable', 'false');
    expect(svg.innerHTML).not.toBe('');
  });

  test('has the full set, takes a size and stroke, and renders nothing for an unknown name', () => {
    expect(ICON_NAMES).toEqual(['today', 'calendar', 'spark', 'chat', 'lock', 'close', 'plus', 'arrow', 'back', 'chevron', 'check', 'alert', 'offline', 'download', 'eye']);
    const { container, rerender } = render(<Icon name="lock" size={16} stroke={2.2} />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('width', '16');
    expect(svg).toHaveAttribute('height', '16');
    expect(svg).toHaveAttribute('stroke-width', '2.2');
    rerender(<Icon name="nope" />);
    expect(container.querySelector('svg')).toBeNull();
  });
});

test('GlassCard renders a section by default, another element on request, and passes props through', () => {
  const { container, rerender } = render(<GlassCard pad aria-label="Summary">x</GlassCard>);
  expect(container.firstChild.tagName).toBe('SECTION');
  expect(container.firstChild).toHaveClass('rh-card', 'rh-card--pad');
  expect(container.firstChild).toHaveAttribute('aria-label', 'Summary');
  rerender(<GlassCard as="div" className="extra">x</GlassCard>);
  expect(container.firstChild.tagName).toBe('DIV');
  expect(container.firstChild).toHaveClass('rh-card', 'extra');
  expect(container.firstChild).not.toHaveClass('rh-card--pad');
});

describe('Button', () => {
  test('defaults to a primary button of type button and fires onClick', () => {
    const onClick = jest.fn();
    render(<Button onClick={onClick}>Save</Button>);
    const btn = screen.getByRole('button', { name: 'Save' });
    expect(btn).toHaveAttribute('type', 'button');
    expect(btn).toHaveClass('rh-btn', 'rh-btn--primary');
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  test.each(['primary', 'secondary', 'text', 'danger'])('variant %s gets its class', variant => {
    render(<Button variant={variant}>Go</Button>);
    expect(screen.getByRole('button', { name: 'Go' })).toHaveClass(`rh-btn--${variant}`);
  });

  test('wide, icon, submit type and disabled', () => {
    const onClick = jest.fn();
    render(<Button wide icon="plus" type="submit" disabled onClick={onClick}>Log period</Button>);
    const btn = screen.getByRole('button', { name: 'Log period' });
    expect(btn).toHaveClass('rh-btn--wide');
    expect(btn).toHaveAttribute('type', 'submit');
    expect(btn).toBeDisabled();
    expect(btn.querySelector('svg.rh-icon')).not.toBeNull();
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });
});

test('Banner: neutral is a polite status, warn is an alert, both show title and body', () => {
  const { rerender } = render(<Banner title="You are offline">Changes sync later.</Banner>);
  const neutral = screen.getByRole('status');
  expect(neutral).toHaveClass('rh-banner');
  expect(neutral).not.toHaveClass('rh-banner--warn');
  expect(neutral).toHaveTextContent('You are offline');
  expect(neutral).toHaveTextContent('Changes sync later.');
  rerender(<Banner tone="warn" title="Could not save">Try again.</Banner>);
  expect(screen.getByRole('alert')).toHaveClass('rh-banner--warn');
});

test('Chip reports its pressed state and toggles through onClick', () => {
  const onClick = jest.fn();
  const { rerender } = render(<Chip onClick={onClick}>Cramps</Chip>);
  const chip = screen.getByRole('button', { name: 'Cramps' });
  expect(chip).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(chip);
  expect(onClick).toHaveBeenCalledTimes(1);
  rerender(<Chip selected onClick={onClick}>Cramps</Chip>);
  expect(screen.getByRole('button', { name: 'Cramps' })).toHaveAttribute('aria-pressed', 'true');
});

describe('ListCard', () => {
  test('a row with onClick is a button showing label, sub-line, value and chevron', () => {
    const onClick = jest.fn();
    render(<ListCard><ListRow label="Reminders" sub="2 on" value="Daily" chevron onClick={onClick} /></ListCard>);
    const row = screen.getByRole('button', { name: /Reminders/ });
    expect(row).toHaveClass('rh-row');
    expect(row).toHaveTextContent('2 on');
    expect(row).toHaveTextContent('Daily');
    expect(row.querySelector('svg.rh-icon')).not.toBeNull();
    fireEvent.click(row);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  test('a row without onClick is not a button and can hold a control at the end', () => {
    const { container } = render(<ListCard className="x"><ListRow label="Usual cycle" value="28 days" /><ListRow label="Motion" end={<input type="checkbox" aria-label="Motion" />} /></ListCard>);
    expect(container.firstChild).toHaveClass('rh-card', 'rh-list', 'x');
    expect(screen.queryByRole('button')).toBeNull();
    expect(container.querySelectorAll('.rh-row')).toHaveLength(2);
    expect(screen.getByRole('checkbox', { name: 'Motion' })).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeNull();
  });
});
