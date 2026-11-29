// Google OAuth sign-in and access token management. See docs/SPEC.md sections 13.1 and 13.4.

import type { CloudAccount, TokenProvider } from './types';

export const GOOGLE_CLIENT_ID: string = (
  import.meta.env.WXT_GOOGLE_CLIENT_ID ?? ''
).trim();

export function hasSignIn(): boolean {
  return GOOGLE_CLIENT_ID.length > 0;
}

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

export const GOOGLE_API_ORIGINS = ['https://www.googleapis.com/*'] as const;

const OAUTH_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const OAUTH_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';

const TOKEN_STORAGE_KEY = 'cloudToken';
const ACCOUNT_STORAGE_KEY = 'cloudAccount';

/** Minimum remaining lifetime (ms) for a cached token to be reused without renewal. */
const TOKEN_MIN_TTL_MS = 60_000;
/** Default token lifetime (seconds) if expires_in is missing from the redirect. */
const DEFAULT_EXPIRES_IN_SECONDS = 3600;

const CANCELLED_ERROR_RE = /did not approve|cancel|closed/i;

interface StoredToken {
  accessToken: string;
  expiresAt: number;
}

/**
 * Request the optional Google API host permission.
 * Must be called directly from a user gesture (no await before it).
 */
export function requestGoogleApiPermission(): Promise<boolean> {
  return browser.permissions.request({ origins: [...GOOGLE_API_ORIGINS] });
}

export function buildAuthUrl(opts: {
  clientId: string;
  redirectUri: string;
  interactive: boolean;
  loginHint?: string;
}): string {
  const params = new URLSearchParams({
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    response_type: 'token',
    scope: DRIVE_SCOPE,
    include_granted_scopes: 'true',
    prompt: opts.interactive ? 'select_account' : 'none',
  });
  if (opts.loginHint) {
    params.set('login_hint', opts.loginHint);
  }
  return `${OAUTH_AUTHORIZE_URL}?${params.toString()}`;
}

export function parseAuthRedirect(
  redirectUrl: string,
  now: number,
):
  | { ok: true; accessToken: string; expiresAt: number }
  | { ok: false; error: 'scopeDenied' | 'failed'; message?: string } {
  let url: URL;
  try {
    url = new URL(redirectUrl);
  } catch {
    return { ok: false, error: 'failed', message: 'Invalid redirect URL' };
  }

  const fragment = url.hash.startsWith('#') ? url.hash.slice(1) : url.hash;
  const params = new URLSearchParams(fragment);

  const error = params.get('error');
  if (error) {
    const description = params.get('error_description');
    return {
      ok: false,
      error: 'failed',
      message: description ? `${error}: ${description}` : error,
    };
  }

  const accessToken = params.get('access_token');
  if (!accessToken) {
    return { ok: false, error: 'failed', message: 'Missing access_token' };
  }

  const scopeParam = params.get('scope');
  if (scopeParam !== null) {
    const grantedScopes = scopeParam.split(/\s+/).filter(Boolean);
    if (!grantedScopes.includes(DRIVE_SCOPE)) {
      return { ok: false, error: 'scopeDenied' };
    }
  }

  const rawExpiresIn = params.get('expires_in');
  const parsedExpiresIn =
    rawExpiresIn !== null && rawExpiresIn.trim() !== ''
      ? Number(rawExpiresIn)
      : NaN;
  const expiresInSeconds =
    Number.isFinite(parsedExpiresIn) && parsedExpiresIn >= 0
      ? parsedExpiresIn
      : DEFAULT_EXPIRES_IN_SECONDS;

  return {
    ok: true,
    accessToken,
    expiresAt: now + expiresInSeconds * 1000,
  };
}

export interface StorageAreaLike {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface AuthDeps {
  clientId: string;
  identity: {
    launchWebAuthFlow(details: {
      url: string;
      interactive: boolean;
    }): Promise<string | undefined>;
    getRedirectURL(): string;
  };
  session: StorageAreaLike;
  local: StorageAreaLike;
  fetch: typeof fetch;
  now: () => number;
}

export interface Auth {
  signIn(): Promise<
    | { ok: true }
    | {
        ok: false;
        error: 'notConfigured' | 'cancelled' | 'scopeDenied' | 'failed';
        message?: string;
      }
  >;
  getAccessToken: TokenProvider;
  signOut(): Promise<void>;
  getAccount(): Promise<CloudAccount | null>;
  setAccount(account: CloudAccount): Promise<void>;
}

function parseStoredToken(raw: unknown): StoredToken | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (
    typeof rec.accessToken === 'string' &&
    rec.accessToken.length > 0 &&
    typeof rec.expiresAt === 'number' &&
    Number.isFinite(rec.expiresAt)
  ) {
    return { accessToken: rec.accessToken, expiresAt: rec.expiresAt };
  }
  return null;
}

function parseStoredAccount(raw: unknown): CloudAccount | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (
    typeof rec.email === 'string' &&
    rec.email.length > 0 &&
    typeof rec.name === 'string'
  ) {
    return { email: rec.email, name: rec.name };
  }
  return null;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function createAuth(deps: AuthDeps): Auth {
  let inFlightRenewal: Promise<string | null> | null = null;

  async function readToken(): Promise<StoredToken | null> {
    const res = await deps.session.get(TOKEN_STORAGE_KEY);
    return parseStoredToken(res[TOKEN_STORAGE_KEY]);
  }

  async function writeToken(token: StoredToken): Promise<void> {
    await deps.session.set({ [TOKEN_STORAGE_KEY]: token });
  }

  async function getAccount(): Promise<CloudAccount | null> {
    const res = await deps.local.get(ACCOUNT_STORAGE_KEY);
    return parseStoredAccount(res[ACCOUNT_STORAGE_KEY]);
  }

  async function setAccount(account: CloudAccount): Promise<void> {
    await deps.local.set({
      [ACCOUNT_STORAGE_KEY]: { email: account.email, name: account.name },
    });
  }

  async function signIn(): Promise<
    | { ok: true }
    | {
        ok: false;
        error: 'notConfigured' | 'cancelled' | 'scopeDenied' | 'failed';
        message?: string;
      }
  > {
    const clientId = deps.clientId.trim();
    if (!clientId) {
      return { ok: false, error: 'notConfigured' };
    }

    const url = buildAuthUrl({
      clientId,
      redirectUri: deps.identity.getRedirectURL(),
      interactive: true,
    });

    let redirectUrl: string | undefined;
    try {
      redirectUrl = await deps.identity.launchWebAuthFlow({
        url,
        interactive: true,
      });
    } catch (err) {
      const message = errorMessage(err);
      if (CANCELLED_ERROR_RE.test(message)) {
        return { ok: false, error: 'cancelled', message };
      }
      return { ok: false, error: 'failed', message };
    }

    if (!redirectUrl) {
      return { ok: false, error: 'failed', message: 'Empty redirect URL' };
    }

    const parsed = parseAuthRedirect(redirectUrl, deps.now());
    if (!parsed.ok) {
      return parsed;
    }

    await writeToken({
      accessToken: parsed.accessToken,
      expiresAt: parsed.expiresAt,
    });
    return { ok: true };
  }

  // Bumped by signOut so a renewal still in flight does not store its token.
  let authGeneration = 0;

  async function renewSilently(): Promise<string | null> {
    const generation = authGeneration;
    const clientId = deps.clientId.trim();
    if (!clientId) return null;

    const account = await getAccount();
    if (!account) return null;

    const url = buildAuthUrl({
      clientId,
      redirectUri: deps.identity.getRedirectURL(),
      interactive: false,
      loginHint: account.email,
    });

    let redirectUrl: string | undefined;
    try {
      redirectUrl = await deps.identity.launchWebAuthFlow({
        url,
        interactive: false,
      });
    } catch {
      return null;
    }

    if (!redirectUrl) return null;

    const parsed = parseAuthRedirect(redirectUrl, deps.now());
    if (!parsed.ok) return null;
    if (generation !== authGeneration) return null;

    await writeToken({
      accessToken: parsed.accessToken,
      expiresAt: parsed.expiresAt,
    });
    return parsed.accessToken;
  }

  function startOrJoinRenewal(): Promise<string | null> {
    if (!inFlightRenewal) {
      inFlightRenewal = renewSilently().finally(() => {
        inFlightRenewal = null;
      });
    }
    return inFlightRenewal;
  }

  async function getAccessToken(opts?: {
    forceRefresh?: boolean;
  }): Promise<string | null> {
    if (!opts?.forceRefresh) {
      const stored = await readToken();
      if (stored && stored.expiresAt - deps.now() >= TOKEN_MIN_TTL_MS) {
        return stored.accessToken;
      }
    }
    return startOrJoinRenewal();
  }

  async function signOut(): Promise<void> {
    authGeneration += 1;
    const stored = await readToken();
    if (stored) {
      try {
        await deps.fetch(OAUTH_REVOKE_URL, {
          method: 'POST',
          mode: 'no-cors',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: stored.accessToken }),
        });
      } catch {
        // Best-effort revoke; always clear local credentials.
      }
    }
    await Promise.all([
      deps.session.remove(TOKEN_STORAGE_KEY),
      deps.local.remove(ACCOUNT_STORAGE_KEY),
    ]);
  }

  return {
    signIn,
    getAccessToken,
    signOut,
    getAccount,
    setAccount,
  };
}

let cachedAuth: Auth | null = null;

function wrapStorageArea(area: StorageAreaLike): StorageAreaLike {
  return {
    get: (key) => area.get(key),
    set: (items) => area.set(items),
    remove: (key) => area.remove(key),
  };
}

/**
 * Lazily created singleton using browser.identity, browser.storage.session,
 * browser.storage.local, globalThis.fetch, Date.now and GOOGLE_CLIENT_ID.
 */
export function getAuth(): Auth {
  if (!cachedAuth) {
    cachedAuth = createAuth({
      clientId: GOOGLE_CLIENT_ID,
      identity: {
        launchWebAuthFlow: (details) =>
          browser.identity.launchWebAuthFlow(details),
        getRedirectURL: () => browser.identity.getRedirectURL(),
      },
      session: wrapStorageArea(browser.storage.session),
      local: wrapStorageArea(browser.storage.local),
      fetch: (input, init) => globalThis.fetch(input, init),
      now: () => Date.now(),
    });
  }
  return cachedAuth;
}
