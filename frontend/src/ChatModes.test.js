import React from 'react';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

jest.mock('./api', () => ({
  ...jest.requireActual('./api'),
  API: { chat: { history: jest.fn(), send: jest.fn() } },
}));

const { API } = require('./api');
const { setLanguage } = require('./i18n');
const { findUntranslated } = require('./i18n/testUtils');
const { ChatDrawer } = require('./App');

beforeEach(() => {
  jest.clearAllMocks();
  Element.prototype.scrollIntoView = jest.fn();
  API.chat.history.mockResolvedValue([]);
});
afterEach(() => act(() => { setLanguage('en'); }));

const open = async () => {
  const view = render(<ChatDrawer token="tok" onClose={jest.fn()} />);
  await screen.findByText(/What's on your mind today/);
  return view;
};
const ask = async (text, reply) => {
  API.chat.send.mockResolvedValue({ session_id: 's1', message_id: 'm1', answer: 'Luna reply', support: null, ...reply });
  userEvent.type(screen.getByRole('textbox'), text);
  userEvent.click(screen.getByRole('button', { name: 'Send' }));
  await screen.findByText(reply && reply.answer ? reply.answer : 'Luna reply');
};
const CRISIS = { answer: 'I am here with you.', support: { kind: 'crisis', helpline: '14416' } };

describe('chat modes', () => {
  test('Health question is the default mode and is sent with the message', async () => {
    await open();

    expect(screen.getByRole('button', { name: 'Health question' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Just talk' })).toHaveAttribute('aria-pressed', 'false');
    await ask('Is my cycle regular?');

    expect(API.chat.send).toHaveBeenCalledWith({ question: 'Is my cycle regular?', include_context: true, mode: 'health' }, 'tok');
  });

  test('Just talk sends mode "talk" and changes the placeholder and the line under the composer', async () => {
    await open();
    expect(screen.getByText(/AI companion, not a doctor/)).toBeInTheDocument();

    userEvent.click(screen.getByRole('button', { name: 'Just talk' }));

    expect(screen.getByRole('button', { name: 'Just talk' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByPlaceholderText("Tell Luna what's on your mind…")).toBeInTheDocument();
    expect(screen.getByText('Luna is an AI, not a person or a therapist.')).toBeInTheDocument();
    expect(screen.queryByText(/AI companion, not a doctor/)).not.toBeInTheDocument();
    await ask('Rough day');
    expect(API.chat.send).toHaveBeenCalledWith({ question: 'Rough day', include_context: true, mode: 'talk' }, 'tok');
  });

  test('both placeholders are short enough not to be clipped', async () => {
    await open();
    expect(screen.getByRole('textbox').getAttribute('placeholder').length).toBeLessThanOrEqual(32);
    userEvent.click(screen.getByRole('button', { name: 'Just talk' }));
    expect(screen.getByRole('textbox').getAttribute('placeholder').length).toBeLessThanOrEqual(32);
  });

  test('the mode can be switched back and applies to the next message only', async () => {
    await open();
    userEvent.click(screen.getByRole('button', { name: 'Just talk' }));
    userEvent.click(screen.getByRole('button', { name: 'Health question' }));
    await ask('Tips for cramps');

    expect(API.chat.send.mock.calls[0][0].mode).toBe('health');
  });
});

describe('crisis support card', () => {
  test('a crisis reply shows the card with a call link built from the number the server sent', async () => {
    await open();
    await ask('I feel hopeless', CRISIS);

    const card = screen.getByRole('group', { name: "You don't have to carry this alone" });
    expect(card).toHaveTextContent('Tele-MANAS is a free government helpline, open 24 hours, in Hindi and English.');
    expect(screen.getByRole('link', { name: 'Call 14416' })).toHaveAttribute('href', 'tel:14416');
    expect(screen.getByText('I am here with you.')).toBeInTheDocument();
  });

  test('the number shown is whatever the server sends, not a value in the app', async () => {
    await open();
    await ask('I feel hopeless', { ...CRISIS, support: { kind: 'crisis', helpline: '1800599' } });

    expect(screen.getByRole('link', { name: 'Call 1800599' })).toHaveAttribute('href', 'tel:1800599');
  });

  test('"Not now" hides the card and keeps the reply', async () => {
    await open();
    await ask('I feel hopeless', CRISIS);

    userEvent.click(screen.getByRole('button', { name: 'Not now' }));

    expect(screen.queryByRole('link', { name: 'Call 14416' })).not.toBeInTheDocument();
    expect(screen.getByText('I am here with you.')).toBeInTheDocument();
  });

  test.each([
    ['no support object', null],
    ['an urgent-care reply', { kind: 'urgent_care' }],
    ['a crisis reply without a usable number', { kind: 'crisis', helpline: 'call us' }],
  ])('no card for %s', async (_, support) => {
    await open();
    await ask('hello', { support });

    expect(screen.queryByText("You don't have to carry this alone")).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  test('in Hindi the switch, the AI line and the card have no English left', async () => {
    act(() => { setLanguage('hi'); });
    const { container } = render(<ChatDrawer token="tok" onClose={jest.fn()} />);
    await screen.findByText(/नमस्ते! 👋 मैं Luna हूँ/);
    userEvent.click(screen.getByRole('button', { name: 'बस बात करें' }));
    expect(screen.getByText('Luna एक एआई है, कोई इंसान या थेरेपिस्ट नहीं।')).toBeInTheDocument();
    API.chat.send.mockResolvedValue({ session_id: 's1', message_id: 'm1', answer: 'मैं आपके साथ हूँ।', support: { kind: 'crisis', helpline: '14416' } });
    userEvent.type(screen.getByRole('textbox'), 'मन भारी है');
    userEvent.click(screen.getByRole('button', { name: 'भेजें' }));

    expect(await screen.findByRole('link', { name: '14416 पर कॉल करें' })).toHaveAttribute('href', 'tel:14416');
    expect(screen.getByText('आपको यह सब अकेले नहीं सहना है')).toBeInTheDocument();
    expect(screen.getByText(/टेली-मानस एक मुफ़्त सरकारी हेल्पलाइन है/)).toBeInTheDocument();
    expect(findUntranslated(container)).toEqual([]);
  });
});

describe('switching mode starts a new chat session', () => {
  test('after a switch the next send carries no session_id from the other mode, and the earlier messages stay visible', async () => {
    await open();
    await ask('Is my cycle regular?', { session_id: 's-health', answer: 'Health answer' });
    expect(API.chat.send.mock.calls[0][0].session_id).toBeUndefined();

    userEvent.click(screen.getByRole('button', { name: 'Just talk' }));
    await ask('Rough day', { session_id: 's-talk', answer: 'Talk answer' });
    const second = API.chat.send.mock.calls[1][0];
    expect(second.mode).toBe('talk');
    expect(second.session_id).not.toBe('s-health');
    expect(screen.getByText('Health answer')).toBeInTheDocument();

    userEvent.click(screen.getByRole('button', { name: 'Health question' }));
    await ask('Another question', { session_id: 's-health-2', answer: 'Health answer 2' });
    const third = API.chat.send.mock.calls[2][0];
    expect(third.mode).toBe('health');
    expect(third.session_id).not.toBe('s-health');
    expect(third.session_id).not.toBe('s-talk');
  });

  test('without a switch the same session id is reused', async () => {
    await open();
    await ask('one', { session_id: 's1', answer: 'A1' });
    await ask('two', { session_id: 's1', answer: 'A2' });
    expect(API.chat.send.mock.calls[1][0].session_id).toBe('s1');
  });
});
