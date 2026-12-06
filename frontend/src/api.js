import { API_BASE } from './config';
import { clearSession, getAccessToken, getRefreshToken, setTokens } from './tokenStore';
import { getLanguage } from './i18n';
import { translateServer, errorStatusMessage, connectionProblemMessage, consentRequiredMessage, planRequiredMessage } from './serverMessages';

// Endpoints where a 401 means "wrong credentials", not "expired session".
const NO_REFRESH_PREFIXES = [
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/google',
  '/auth/request-password-reset',
  '/auth/reset-password',
];

export class ApiError extends Error {
  // `message` is shown to the user (translated when created). `rawMessage` is the server's own, untranslated
  // text: branch on it (with `status`), never on `message`, which is in the app language.
  constructor(message, { status, detail, rawMessage } = {}) {
    super(message);
    this.name = 'ApiError';
    this.rawMessage = rawMessage;
    this.status = status;
    this.detail = detail;
    this.code = detail && typeof detail === 'object' && !Array.isArray(detail) ? detail.code : undefined;
  }
}

// Fixed server messages come back in the app language; validation text with values and other dynamic
// details have no catalog entry and stay in English. Errors are translated when created (shown once).
// The server's own text for an error detail (English, untranslated), or undefined when there is none.
export function rawMessageFromDetail(detail) {
  if (typeof detail === 'string' && detail) return detail;
  if (Array.isArray(detail) && detail[0] && detail[0].msg) return String(detail[0].msg);
  if (detail && typeof detail === 'object' && !Array.isArray(detail)) {
    if (detail.code === 'consent_required' || detail.code === 'plan_required') return undefined;
    if (typeof detail.message === 'string') return detail.message;
  }
  return undefined;
}

export function messageFromDetail(detail, status) {
  const raw = rawMessageFromDetail(detail);
  if (raw !== undefined) return translateServer(raw);
  if (detail && typeof detail === 'object' && !Array.isArray(detail)) {
    if (detail.code === 'consent_required') return consentRequiredMessage();
    if (detail.code === 'plan_required') return planRequiredMessage();
  }
  return errorStatusMessage(status);
}

const CONNECTION_RAW = 'Connection problem. Please try again.';
// A rejected fetch (offline, DNS, CORS...) becomes a translated error instead of the browser's English text.
const networkError = () => new ApiError(connectionProblemMessage(), { status: 0, rawMessage: CONNECTION_RAW });

function emit(name, detail) {
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

function expireSession() {
  clearSession();
  emit('luna:session-expired');
}

async function toApiError(res) {
  const body = await res.json().catch(() => ({}));
  const detail = body ? body.detail : undefined;
  const error = new ApiError(messageFromDetail(detail, res.status), { status: res.status, detail, rawMessage: rawMessageFromDetail(detail) });
  if (res.status === 403 && error.code === 'consent_required') {
    emit('luna:consent-required', { purpose: detail.purpose });
  } else if (res.status === 403 && error.code === 'plan_required') {
    emit('luna:plan-required');
  }
  return error;
}

let refreshing = null;

// One refresh at a time: concurrent 401s share the same in-flight refresh.
// Resolves to { token } on success, { rejected: true } when the server definitively refused
// the refresh token (or there is none), or { rejected: false, status } for a transient failure.
function refreshTokens() {
  if (refreshing) return refreshing;
  const refreshToken = getRefreshToken();
  if (!refreshToken) return Promise.resolve({ rejected: true });

  refreshing = (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refreshToken }),
      });
      if (res.status === 400 || res.status === 401) return { rejected: true };
      if (!res.ok) return { rejected: false, status: res.status };
      const data = await res.json();
      await setTokens({ accessToken: data.access_token, refreshToken: data.refresh_token });
      emit('luna:tokens-refreshed', { accessToken: data.access_token });
      return { token: data.access_token };
    } catch (e) {
      return { rejected: false };
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

export async function req(path, opts = {}, token = null, retried = false) {
  // Prefer the freshest stored token so callers holding a stale one don't trigger needless refreshes.
  const bearer = token ? getAccessToken() || token : null;
  const headers = {
    'Content-Type': 'application/json',
    ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
    ...opts.headers,
  };
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, { ...opts, headers });
  } catch (e) {
    throw networkError();
  }

  if (res.status === 401 && token && !retried && !NO_REFRESH_PREFIXES.some(p => path.startsWith(p))) {
    const result = await refreshTokens();
    if (result.token) return req(path, opts, result.token, true);
    if (result.rejected) expireSession();
    else throw new ApiError(connectionProblemMessage(), { status: result.status || 0, rawMessage: CONNECTION_RAW });
  }
  if (!res.ok) throw await toApiError(res);
  return res.json();
}

// The AI endpoints answer in the app language. Only 'hi' is sent as such; English, the pseudo-locale and anything else send 'en'.
const aiLanguage = () => (getLanguage() === 'hi' ? 'hi' : 'en');

const post = (path, body, token) => req(path, { method: 'POST', body: JSON.stringify(body) }, token);

export const API = {
  auth: {
    register: d => post('/auth/register', d),
    login: d => post('/auth/login', d),
    status: t => req('/auth/status', {}, t),
    requestPasswordReset: d => post('/auth/request-password-reset', d),
    resetPassword: d => post('/auth/reset-password', d),
    getGoogleAuthUrl: () => req('/auth/google/auth-url'),
    googleCallback: (code, { accepted = false, adult = false } = {}) => {
      const query = new URLSearchParams({
        code,
        accepted_privacy_policy: String(accepted),
        confirmed_18_plus: String(adult),
      });
      return req(`/auth/google/callback?${query}`, { method: 'POST' });
    },
    googleIdToken: (idToken, { accepted = false, adult = false } = {}) => post('/auth/google/id-token', {
      id_token: idToken,
      accepted_privacy_policy: accepted,
      confirmed_18_plus: adult,
    }),
  },
  verify: {
    check: token => post('/verify/check', { token }),
    complete: (token, password, consents = {}) => post('/verify/complete', {
      token,
      password,
      accepted_privacy_policy: consents.accepted === true,
      confirmed_18_plus: consents.adult === true,
    }),
    resend: email => post('/verify/resend', { email }),
  },
  periods: {
    list: t => req('/periods/', {}, t),
    prediction: t => req('/periods/prediction', {}, t),
    create: (d, t) => post('/periods/', d, t),
    update: (id, d, t) => req(`/periods/${id}`, { method: 'PUT', body: JSON.stringify(d) }, t),
    remove: (id, t) => req(`/periods/${id}`, { method: 'DELETE' }, t),
  },
  logs: {
    list: (from, to, t) => req(`/logs/?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, {}, t),
    put: (date, d, t) => req(`/logs/${encodeURIComponent(date)}`, { method: 'PUT', body: JSON.stringify(d) }, t),
    remove: (date, t) => req(`/logs/${encodeURIComponent(date)}`, { method: 'DELETE' }, t),
  },
  medications: {
    list: (t, includeArchived = false) => req(`/medications/${includeArchived ? '?include_archived=true' : ''}`, {}, t),
    create: (name, t) => post('/medications/', { name }, t),
    update: (id, patch, t) => req(`/medications/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }, t),
    remove: (id, t) => req(`/medications/${id}`, { method: 'DELETE' }, t),
  },
  questionnaires: {
    latest: t => req('/questionnaires/latest', {}, t),
    submit: (d, t) => post('/questionnaires/', d, t),
  },
  analysis: {
    list: t => req('/analysis/', {}, t),
    generate: (d, t) => post('/analysis/', { ...d, language: aiLanguage() }, t),
    latest: (type, t) => req(`/analysis/latest/${type}`, {}, t),
  },
  chat: {
    send: (d, t) => post('/chat/ask', { ...d, language: aiLanguage() }, t),
    history: t => req('/chat/history', {}, t),
  },
  aiReports: {
    create: (d, t) => post('/ai-reports', d, t),
  },
  consents: {
    get: t => req('/consents', {}, t),
    set: (purpose, granted, t) => post('/consents', { purpose, granted }, t),
  },
  // Google Play billing. verify sends only the two fields the server reads; the purchase token is never stored.
  billing: {
    status: t => req('/billing/status', {}, t),
    verify: ({ purchase_token, product_id }, t) => post('/billing/verify', { purchase_token, product_id }, t),
    refresh: t => post('/billing/refresh', {}, t),
  },
  account: {
    export: t => req('/account/export', {}, t),
    delete: t => post('/account/delete', { confirm: 'DELETE' }, t),
  },
};
