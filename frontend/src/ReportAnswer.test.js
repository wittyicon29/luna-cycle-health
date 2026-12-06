import React from 'react';
import { render, screen, act, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

jest.mock('./api', () => ({
  ...jest.requireActual('./api'),
  API: {
    chat: { history: jest.fn(), send: jest.fn() },
    analysis: { list: jest.fn(), latest: jest.fn(), generate: jest.fn() },
    aiReports: { create: jest.fn() },
  },
}));

const { API, ApiError } = require('./api');
const { setLanguage } = require('./i18n');
const { findUntranslated } = require('./i18n/testUtils');
const { ChatDrawer, AnalysisDrawer } = require('./App');
const ReportAnswer = require('./ReportAnswer').default;

const HISTORY = [
  { id: 'u-1', session_id: 'a', role: 'user', content: 'my question', created_at: '2026-10-01T10:00:00' },
  { id: 'a-1', session_id: 'a', role: 'assistant', content: 'stored answer', created_at: '2026-10-01T10:00:05' },
];
const ANALYSIS = {
  id: 'an-1', analysis_type: 'cycle_health', created_at: '2026-10-01T10:00:00', cycle_health_score: 80,
  llm_response: JSON.stringify({ simple_summary: 'Your cycles look steady.' }),
  user_report: { simple_summary: 'Your cycles look steady.' }, medical_analysis: null, predictions: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  Element.prototype.scrollIntoView = jest.fn();
  API.chat.history.mockResolvedValue(HISTORY);
  API.analysis.list.mockResolvedValue([ANALYSIS]);
  API.analysis.latest.mockResolvedValue(ANALYSIS);
  API.aiReports.create.mockResolvedValue({ id: 'r-1', status: 'received' });
});
afterEach(() => act(() => { setLanguage('en'); }));

const control = props => render(
  <ReportAnswer label="Report this answer" targetType="chat_message" targetId="a-1" token="tok" {...props} />,
);
const openDialog = () => {
  userEvent.click(screen.getByRole('button', { name: 'Report this answer' }));
  return screen.getByRole('dialog', { name: 'Report this answer' });
};

describe('the report dialog', () => {
  test('opens as a dialog with the five reasons, and cannot be sent before one is chosen', () => {
    control();

    const dialog = openDialog();

    expect(within(dialog).getAllByRole('radio').map(r => r.value)).toEqual(['harmful', 'incorrect', 'inappropriate', 'not_helpful', 'other']);
    expect(within(dialog).getByRole('group', { name: 'What is wrong with this answer?' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Send report' })).toBeDisabled();
    expect(within(dialog).getByLabelText('Add details (optional)')).toHaveAttribute('maxlength', '500');
    expect(within(dialog).getByText(/A copy of this answer is sent with your report/)).toBeInTheDocument();
  });

  test('sends the target, the reason and the trimmed comment, then confirms', async () => {
    control();
    const dialog = openDialog();

    userEvent.click(within(dialog).getByLabelText('It is wrong or misleading'));
    userEvent.type(within(dialog).getByLabelText('Add details (optional)'), '  not true for me ');
    userEvent.click(within(dialog).getByRole('button', { name: 'Send report' }));

    expect(await screen.findByText('Thank you. Your report has been sent.')).toHaveAttribute('role', 'status');
    expect(API.aiReports.create).toHaveBeenCalledTimes(1);
    expect(API.aiReports.create).toHaveBeenCalledWith(
      { target_type: 'chat_message', target_id: 'a-1', reason: 'incorrect', comment: 'not true for me' }, 'tok');

    userEvent.click(screen.getByRole('button', { name: 'Done' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Reported. Thank you.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Report this answer' })).not.toBeInTheDocument();
  });

  test('an empty comment is sent as null', async () => {
    control();
    const dialog = openDialog();
    userEvent.click(within(dialog).getByLabelText('Something else'));
    userEvent.click(within(dialog).getByRole('button', { name: 'Send report' }));

    await screen.findByText('Thank you. Your report has been sent.');
    expect(API.aiReports.create.mock.calls[0][0]).toEqual({ target_type: 'chat_message', target_id: 'a-1', reason: 'other', comment: null });
  });

  test('a failure shows the message, keeps what was typed and can be retried', async () => {
    API.aiReports.create.mockRejectedValueOnce(new ApiError('Connection problem. Please try again.', { status: 0 }));
    control();
    const dialog = openDialog();
    userEvent.click(within(dialog).getByLabelText('It did not help'));
    userEvent.type(within(dialog).getByLabelText('Add details (optional)'), 'details');
    userEvent.click(within(dialog).getByRole('button', { name: 'Send report' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Connection problem. Please try again.');
    expect(within(dialog).getByLabelText('It did not help')).toBeChecked();
    expect(within(dialog).getByLabelText('Add details (optional)')).toHaveValue('details');
    expect(screen.getByRole('button', { name: 'Report this answer' })).toBeInTheDocument();

    userEvent.click(within(dialog).getByRole('button', { name: 'Send report' }));

    expect(await screen.findByText('Thank you. Your report has been sent.')).toBeInTheDocument();
    expect(API.aiReports.create).toHaveBeenCalledTimes(2);
  });

  test('Cancel and Escape close the dialog without sending', () => {
    control();
    userEvent.click(within(openDialog()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    openDialog();
    userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(API.aiReports.create).not.toHaveBeenCalled();
  });

  test('nothing is rendered without a target id', () => {
    const { container } = control({ targetId: undefined });
    expect(container).toBeEmptyDOMElement();
  });

  test('in Hindi the control, the dialog and the confirmation have no English left', async () => {
    act(() => { setLanguage('hi'); });
    render(<ReportAnswer label="इस जवाब की शिकायत करें" targetType="chat_message" targetId="a-1" token="tok" />);
    userEvent.click(screen.getByRole('button', { name: 'इस जवाब की शिकायत करें' }));
    const dialog = screen.getByRole('dialog', { name: 'इस जवाब की शिकायत करें' });
    expect(findUntranslated(document.body)).toEqual([]);

    userEvent.click(within(dialog).getByLabelText('यह गलत या भ्रामक है'));
    userEvent.click(within(dialog).getByRole('button', { name: 'शिकायत भेजें' }));

    expect(await screen.findByText('धन्यवाद। आपकी शिकायत भेज दी गई है।')).toBeInTheDocument();
    expect(findUntranslated(document.body)).toEqual([]);
    userEvent.click(screen.getByRole('button', { name: 'हो गया' }));
    expect(screen.getByText('शिकायत दर्ज हो गई। धन्यवाद।')).toBeInTheDocument();
  });
});

describe('where the control appears', () => {
  test('under a stored Luna reply, and not under the welcome message or the user\'s own message', async () => {
    render(<ChatDrawer token="tok" onClose={jest.fn()} />);
    await screen.findByText('stored answer');

    const buttons = screen.getAllByRole('button', { name: 'Report this answer' });
    expect(buttons).toHaveLength(1);
    // eslint-disable-next-line testing-library/no-node-access
    expect(buttons[0].closest('.bubble')).toHaveTextContent('stored answer');

    userEvent.click(buttons[0]);
    userEvent.click(screen.getByLabelText('It could be harmful or unsafe'));
    userEvent.click(screen.getByRole('button', { name: 'Send report' }));
    await screen.findByText('Thank you. Your report has been sent.');
    expect(API.aiReports.create).toHaveBeenCalledWith(
      { target_type: 'chat_message', target_id: 'a-1', reason: 'harmful', comment: null }, 'tok');
  });

  test('a reply that has just arrived is reported by the message id the server returned', async () => {
    API.chat.history.mockResolvedValue([]);
    API.chat.send.mockResolvedValue({ session_id: 's1', message_id: 'new-9', answer: 'fresh answer', support: null });
    render(<ChatDrawer token="tok" onClose={jest.fn()} />);
    await screen.findByText(/What's on your mind today/);
    expect(screen.queryByRole('button', { name: 'Report this answer' })).not.toBeInTheDocument();

    userEvent.type(screen.getByRole('textbox'), 'hello');
    userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText('fresh answer');
    userEvent.click(screen.getByRole('button', { name: 'Report this answer' }));
    userEvent.click(screen.getByLabelText('Something else'));
    userEvent.click(screen.getByRole('button', { name: 'Send report' }));

    await waitFor(() => expect(API.aiReports.create).toHaveBeenCalledWith(
      { target_type: 'chat_message', target_id: 'new-9', reason: 'other', comment: null }, 'tok'));
  });

  test('an error bubble has no report control', async () => {
    API.chat.history.mockResolvedValue([]);
    API.chat.send.mockRejectedValue(new ApiError('Luna is unavailable right now. Please try again in a moment.', { status: 502 }));
    render(<ChatDrawer token="tok" onClose={jest.fn()} />);
    await screen.findByText(/What's on your mind today/);

    userEvent.type(screen.getByRole('textbox'), 'hello');
    userEvent.click(screen.getByRole('button', { name: 'Send' }));

    await screen.findByText(/Luna is unavailable right now/);
    expect(screen.queryByRole('button', { name: 'Report this answer' })).not.toBeInTheDocument();
  });

  test('the insights drawer has "Report a problem" for the analysis on screen', async () => {
    render(<AnalysisDrawer token="tok" onClose={jest.fn()} />);

    userEvent.click(await screen.findByRole('button', { name: 'Report a problem' }));
    const dialog = screen.getByRole('dialog', { name: 'Report a problem' });
    userEvent.click(within(dialog).getByLabelText('It is wrong or misleading'));
    userEvent.click(within(dialog).getByRole('button', { name: 'Send report' }));

    await screen.findByText('Thank you. Your report has been sent.');
    expect(API.aiReports.create).toHaveBeenCalledWith(
      { target_type: 'analysis', target_id: 'an-1', reason: 'incorrect', comment: null }, 'tok');
  });
});
