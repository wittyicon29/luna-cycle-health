import React, { useState } from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import Sheet from './Sheet';
import { setLanguage } from '../i18n';

afterEach(() => { act(() => { setLanguage('en'); }); });

function Harness({ onCloseSpy = () => {}, ...props }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>Open</button>
      {open && (
        <Sheet title="Log period" onClose={() => { onCloseSpy(); setOpen(false); }} {...props}>
          <button type="button">First</button>
          <button type="button">Last</button>
        </Sheet>
      )}
    </div>
  );
}

const open = () => {
  const opener = screen.getByRole('button', { name: 'Open' });
  opener.focus();
  fireEvent.click(opener);
  return opener;
};

test('is a modal dialog labelled by its title, with subtitle, body and footer', () => {
  render(<Harness subtitle="Fri 4 Dec" footer={<button type="button">Save</button>} />);
  open();
  const dialog = screen.getByRole('dialog', { name: 'Log period' });
  expect(dialog).toHaveAttribute('aria-modal', 'true');
  expect(dialog).toHaveClass('rh-sheet');
  expect(dialog).not.toHaveClass('rh-sheet--full');
  expect(dialog).toHaveTextContent('Fri 4 Dec');
  expect(screen.getByRole('button', { name: 'Save' }).closest('.rh-sheet-foot')).not.toBeNull();
  expect(screen.getByRole('heading', { name: 'Log period' })).toBeInTheDocument();
});

test('moves focus in on open and back to the opener on close', () => {
  render(<Harness />);
  const opener = open();
  expect(screen.getByRole('dialog')).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(opener).toHaveFocus();
});

test('Escape closes; a click on the scrim closes; a click inside does not', () => {
  const spy = jest.fn();
  render(<Harness onCloseSpy={spy} />);
  open();
  fireEvent.click(screen.getByRole('button', { name: 'First' }));
  expect(spy).not.toHaveBeenCalled();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(spy).toHaveBeenCalledTimes(1);
  open();
  fireEvent.click(screen.getByRole('dialog').parentElement);
  expect(spy).toHaveBeenCalledTimes(2);
});

test('Tab stays inside the sheet in both directions', () => {
  render(<Harness />);
  open();
  const dialog = screen.getByRole('dialog');
  const close = screen.getByRole('button', { name: 'Close' });
  const last = screen.getByRole('button', { name: 'Last' });
  last.focus();
  fireEvent.keyDown(dialog, { key: 'Tab' });
  expect(close).toHaveFocus();
  fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
  expect(last).toHaveFocus();
  dialog.focus();
  fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
  expect(last).toHaveFocus();
});

test('full variant, hidden close button, and a Hindi close label', () => {
  act(() => { setLanguage('hi'); });
  const { rerender } = render(<Sheet title="दिन" onClose={() => {}} full><p>x</p></Sheet>);
  expect(screen.getByRole('dialog')).toHaveClass('rh-sheet--full');
  expect(screen.getByRole('button', { name: 'बंद करें' })).toBeInTheDocument();
  rerender(<Sheet title="दिन" onClose={() => {}} hideClose><p>x</p></Sheet>);
  expect(screen.queryByRole('button')).toBeNull();
});

test('locks page scroll while open and restores it', () => {
  document.body.style.overflow = 'auto';
  const { unmount } = render(<Sheet title="T" onClose={() => {}}><p>x</p></Sheet>);
  expect(document.body.style.overflow).toBe('hidden');
  unmount();
  expect(document.body.style.overflow).toBe('auto');
  document.body.style.overflow = '';
});
