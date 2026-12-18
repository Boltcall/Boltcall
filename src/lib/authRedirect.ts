const PENDING_AUTH_REDIRECT_KEY = 'boltcall_pending_auth_redirect';
const PENDING_AUTH_REDIRECT_TTL_MS = 15 * 60 * 1000;

type StoredAuthRedirect =
  | string
  | {
      path?: string;
      savedAt?: number;
      email?: string;
    };

export function normalizeAuthRedirectPath(path: string | null | undefined): string | null {
  if (!path) return null;
  if (!path.startsWith('/') || path.startsWith('//') || /[\\\u0000-\u001f]/.test(path)) return null;
  const { pathname } = new URL(path, 'https://boltcall.org');
  if (['/signup', '/login', '/auth/callback'].includes(pathname.replace(/\/+$/, ''))) return null;
  return path;
}

export function confirmationRedirectUrl(path?: string) {
  const url = new URL('/auth/callback', window.location.origin);
  const redirect = normalizeAuthRedirectPath(path);
  if (redirect && redirect !== '/setup' && redirect !== '/dashboard') url.searchParams.set('redirect', redirect);
  return url.toString();
}

export function savePendingAuthRedirect(path: string | null | undefined, email?: string) {
  const normalized = normalizeAuthRedirectPath(path);
  if (!normalized) return;
  localStorage.setItem(
    PENDING_AUTH_REDIRECT_KEY,
    JSON.stringify({ path: normalized, savedAt: Date.now(), ...(email ? { email: email.trim().toLowerCase() } : {}) }),
  );
}

export function readPendingAuthRedirect(email?: string | null) {
  const storedValue = localStorage.getItem(PENDING_AUTH_REDIRECT_KEY);
  if (!storedValue) return null;

  let parsed: StoredAuthRedirect = storedValue;
  try {
    parsed = JSON.parse(storedValue) as StoredAuthRedirect;
  } catch {
    parsed = storedValue;
  }

  if (typeof parsed === 'string') {
    return normalizeAuthRedirectPath(parsed);
  }

  if (!parsed || typeof parsed !== 'object') return null;
  if (
    typeof parsed.savedAt === 'number' &&
    Date.now() - parsed.savedAt > PENDING_AUTH_REDIRECT_TTL_MS
  ) {
    clearPendingAuthRedirect();
    return null;
  }

  if (parsed.email && email !== undefined && parsed.email !== email?.trim().toLowerCase()) return null;
  return normalizeAuthRedirectPath(parsed.path);
}

export function clearPendingAuthRedirect() {
  localStorage.removeItem(PENDING_AUTH_REDIRECT_KEY);
}

export function consumePendingAuthRedirect(email?: string | null) {
  const redirect = readPendingAuthRedirect(email);
  clearPendingAuthRedirect();
  return redirect;
}
