import React, { useState } from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import Field from './Field';
import Toggle from './Toggle';
import Checkbox from './Checkbox';
import SegmentedControl from './SegmentedControl';
import Stepper from './Stepper';
import { setLanguage } from '../i18n';
import { findUntranslated } from '../i18n/testUtils';

afterEach(() => { act(() => { setLanguage('en'); }); });

describe('Field', () => {
  test('labels its input, reports changes as strings, shows a hint', () => {
    const onChange = jest.fn();
    render(<Field label="Email" value="" onChange={onChange} hint="Gmail addresses only" inputMode="email" />);
    const input = screen.getByLabelText('Email');
    expect(input).toHaveAttribute('type', 'text');
    expect(input).toHaveAttribute('inputmode', 'email');
    fireEvent.change(input, { target: { value: 'a@b.c' } });
    expect(onChange).toHaveBeenCalledWith('a@b.c');
    expect(screen.getByText('Gmail addresses only')).toBeInTheDocument();
    expect(input).toHaveAttribute('aria-describedby');
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  test('an error marks the input invalid, is announced, and replaces the hint', () => {
    render(<Field label="Password" value="x" onChange={() => {}} hint="Use at least 8 characters" error="Passwords do not match" />);
    const input = screen.getByLabelText('Password');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    const err = screen.getByRole('alert');
    expect(err).toHaveTextContent('Passwords do not match');
    expect(input.getAttribute('aria-describedby')).toBe(err.id);
    expect(screen.queryByText('Use at least 8 characters')).toBeNull();
  });

  test('a password field can be shown and hidden', () => {
    render(<Field label="Password" type="password" value="secret" onChange={() => {}} />);
    const input = screen.getByLabelText('Password');
    expect(input).toHaveAttribute('type', 'password');
    const show = screen.getByRole('button', { name: 'Show' });
    expect(show).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(show);
    expect(input).toHaveAttribute('type', 'text');
    const hide = screen.getByRole('button', { name: 'Hide' });
    expect(hide).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(hide);
    expect(input).toHaveAttribute('type', 'password');
  });

  test('non-password fields have no show button; readOnly passes through', () => {
    render(<Field label="Email" value="a@b.c" onChange={() => {}} readOnly />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByLabelText('Email')).toHaveAttribute('readonly');
  });
});

describe('Toggle', () => {
  test('is a switch that reports the next value', () => {
    const onChange = jest.fn();
    const { rerender } = render(<Toggle checked={false} onChange={onChange} label="Daily nudge" />);
    const sw = screen.getByRole('switch', { name: 'Daily nudge' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(true);
    rerender(<Toggle checked onChange={onChange} label="Daily nudge" />);
    fireEvent.click(screen.getByRole('switch'));
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  test('can be labelled by another element and disabled', () => {
    const onChange = jest.fn();
    render(<><span id="lbl">Motion</span><Toggle checked onChange={onChange} labelledBy="lbl" disabled /></>);
    const sw = screen.getByRole('switch', { name: 'Motion' });
    expect(sw).toBeDisabled();
    fireEvent.click(sw);
    expect(onChange).not.toHaveBeenCalled();
  });
});

test('Checkbox is a real checkbox labelled by its children, links inside stay clickable', () => {
  const onChange = jest.fn();
  const onLink = jest.fn(e => e.preventDefault());
  const { rerender } = render(<Checkbox checked={false} onChange={onChange}>I agree to the <a href="/terms" onClick={onLink}>Terms</a>.</Checkbox>);
  const box = screen.getByRole('checkbox', { name: /I agree to the Terms/ });
  expect(box).not.toBeChecked();
  fireEvent.click(box);
  expect(onChange).toHaveBeenCalledWith(true);
  fireEvent.click(screen.getByRole('link', { name: 'Terms' }));
  expect(onLink).toHaveBeenCalledTimes(1);
  rerender(<Checkbox checked onChange={onChange}>ok</Checkbox>);
  expect(screen.getByRole('checkbox')).toBeChecked();
});

describe('SegmentedControl', () => {
  const OPTIONS = [{ value: 'light', label: 'Light' }, { value: 'moderate', label: 'Moderate' }, { value: 'heavy', label: 'Heavy' }];
  function Harness({ spy }) {
    const [v, setV] = useState('moderate');
    return <SegmentedControl label="Usual flow" options={OPTIONS} value={v} onChange={next => { spy(next); setV(next); }} />;
  }

  test('is a labelled radio group with one checked, tabbable option', () => {
    render(<Harness spy={() => {}} />);
    expect(screen.getByRole('radiogroup', { name: 'Usual flow' })).toBeInTheDocument();
    const radios = screen.getAllByRole('radio');
    expect(radios.map(r => r.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
    expect(radios.map(r => r.getAttribute('tabindex'))).toEqual(['-1', '0', '-1']);
  });

  test('click and arrow keys choose, wrapping at the ends, and focus follows', () => {
    const spy = jest.fn();
    render(<Harness spy={spy} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Heavy' }));
    expect(spy).toHaveBeenLastCalledWith('heavy');
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Heavy' }), { key: 'ArrowRight' });
    expect(spy).toHaveBeenLastCalledWith('light');
    expect(screen.getByRole('radio', { name: 'Light' })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Light' }), { key: 'ArrowLeft' });
    expect(spy).toHaveBeenLastCalledWith('heavy');
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Heavy' }), { key: 'a' });
    expect(spy).toHaveBeenCalledTimes(3);
  });
});

describe('Stepper', () => {
  test('steps within its bounds and formats the value', () => {
    const onChange = jest.fn();
    const { rerender } = render(<Stepper label="Sleep" value={7} onChange={onChange} min={0} max={8} format={v => `${v} h`} />);
    expect(screen.getByRole('group', { name: 'Sleep' })).toHaveTextContent('7 h');
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(onChange).toHaveBeenLastCalledWith(8);
    fireEvent.click(screen.getByRole('button', { name: 'Less' }));
    expect(onChange).toHaveBeenLastCalledWith(6);
    rerender(<Stepper label="Sleep" value={8} onChange={onChange} min={0} max={8} />);
    expect(screen.getByRole('button', { name: 'More' })).toBeDisabled();
    rerender(<Stepper label="Sleep" value={0} onChange={onChange} min={0} max={8} />);
    expect(screen.getByRole('button', { name: 'Less' })).toBeDisabled();
    expect(screen.getByRole('group', { name: 'Sleep' })).toHaveTextContent('0');
  });

  test('uses the step and never passes the bounds', () => {
    const onChange = jest.fn();
    render(<Stepper label="Water" value={7} onChange={onChange} min={0} max={8} step={2} />);
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(onChange).toHaveBeenLastCalledWith(8);
  });
});

test('the strings the controls own are translated in Hindi', () => {
  act(() => { setLanguage('hi'); });
  const { container } = render(
    <>
      <Field label="पासवर्ड" type="password" value="x" onChange={() => {}} />
      <Stepper label="नींद" value={3} onChange={() => {}} />
    </>
  );
  expect(findUntranslated(container)).toEqual([]);
  expect(screen.getByRole('button', { name: 'दिखाएँ' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'कम' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'ज़्यादा' })).toBeInTheDocument();
});
