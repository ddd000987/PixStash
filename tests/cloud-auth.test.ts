import { describe, expect, it, vi } from 'vitest';
import {
  DRIVE_SCOPE,
  buildAuthUrl,
  createAuth,
  parseAuthRedirect,
  type AuthDeps,
  type StorageAreaLike,
} from '../src/lib/cloud/auth';

function createMemoryStorage(): StorageAreaLike & {
  data: Map<string, unknown>;
} {
  const data = new Map<string, unknown>();
  return {
    data,
    async get(key: string) {
      return data.has(key) ? { [key]: data.get(key) } : {};
    },
    async set(items: Record<string, unknown>) {
      for (const [k, v] of Object.entries(items)) {
        data.set(k, v);
      }
    },
    async remove(key: string) {
      data.delete(key);
    },
  };
}

function makeDeps(overrides?: Partial<AuthDeps>) {
  const session = createMemoryStorage();
  const local = createMemoryStorage();
  const launchWebAuthFlow =
    vi.fn<AuthDeps['identity']['launchWebAuthFlow']>();
  const getRedirectURL = vi
    .fn<AuthDeps['identity']['getRedirectURL']>()
    .mockReturnValue('https://faklnlahkkffdplfebfficecilaghgke.chromiumapp.org/');
  const fakeFetch = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(null, { status: 200 }));
  let currentNow = 1_700_000_000_000;

  const deps: AuthDeps = {
    clientId: 'test-client-id.apps.googleusercontent.com',
    identity: { launchWebAuthFlow, getRedirectURL },
    session,
    local,
    fetch: fakeFetch,
    now: () => currentNow,
    ...overrides,
  };

  return {
    deps,
    session,
    local,
    launchWebAuthFlow,
    getRedirectURL,
    fakeFetch,
    setNow(value: number) {
      currentNow = value;
    },
  };
}

describe('buildAuthUrl', () => {
  it('builds interactive auth URL with prompt=select_account and without login_hint', () => {
    const raw = buildAuthUrl({
      clientId: 'cid-123',
      redirectUri: 'https://ext.chromiumapp.org/',
      interactive: true,
    });
    const url = new URL(raw);
    expect(url.origin + url.pathname).toBe(
      'https://accounts.google.com/o/oauth2/v2/auth',
    );
    expect(url.searchParams.get('client_id')).toBe('cid-123');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://ext.chromiumapp.org/',
    );
    expect(url.searchParams.get('response_type')).toBe('token');
    expect(url.searchParams.get('scope')).toBe(DRIVE_SCOPE);
    expect(url.searchParams.get('include_granted_scopes')).toBe('true');
    expect(url.searchParams.get('prompt')).toBe('select_account');
    expect(url.searchParams.has('login_hint')).toBe(false);
  });

  it('builds silent auth URL with prompt=none and login_hint when given', () => {
    const raw = buildAuthUrl({
      clientId: 'cid-123',
      redirectUri: 'https://ext.chromiumapp.org/',
      interactive: false,
      loginHint: 'user@example.com',
    });
    const url = new URL(raw);
    expect(url.searchParams.get('prompt')).toBe('none');
    expect(url.searchParams.get('login_hint')).toBe('user@example.com');
  });
});

describe('parseAuthRedirect', () => {
  const now = 1_000_000;

  it('parses access_token, expires_in and matching scope', () => {
    const res = parseAuthRedirect(
      `https://ext.chromiumapp.org/#access_token=tok123&token_type=Bearer&expires_in=3599&scope=${encodeURIComponent(DRIVE_SCOPE)}`,
      now,
    );
    expect(res).toEqual({
      ok: true,
      accessToken: 'tok123',
      expiresAt: now + 3599 * 1000,
    });
  });

  it('defaults expires_in to 3600 seconds when missing', () => {
    const res = parseAuthRedirect(
      'https://ext.chromiumapp.org/#access_token=tok123',
      now,
    );
    expect(res).toEqual({
      ok: true,
      accessToken: 'tok123',
      expiresAt: now + 3600 * 1000,
    });
  });

  it('returns failed on OAuth error fragment', () => {
    const res = parseAuthRedirect(
      'https://ext.chromiumapp.org/#error=access_denied&error_description=User+denied',
      now,
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toBe('failed');
    expect(res.message).toContain('access_denied');
  });

  it('returns scopeDenied when scope param is present without DRIVE_SCOPE', () => {
    const res = parseAuthRedirect(
      'https://ext.chromiumapp.org/#access_token=tok123&expires_in=3600&scope=openid%20email',
      now,
    );
    expect(res).toEqual({ ok: false, error: 'scopeDenied' });
  });

  it('accepts multiple scopes when DRIVE_SCOPE is included', () => {
    const res = parseAuthRedirect(
      `https://ext.chromiumapp.org/#access_token=tok123&expires_in=1200&scope=${encodeURIComponent(`openid ${DRIVE_SCOPE}`)}`,
      now,
    );
    expect(res).toEqual({
      ok: true,
      accessToken: 'tok123',
      expiresAt: now + 1200 * 1000,
    });
  });
});

describe('createAuth', () => {
  describe('signIn', () => {
    it('returns notConfigured when clientId is empty', async () => {
      const { deps, launchWebAuthFlow } = makeDeps({ clientId: '   ' });
      const auth = createAuth(deps);

      expect(await auth.signIn()).toEqual({
        ok: false,
        error: 'notConfigured',
      });
      expect(launchWebAuthFlow).not.toHaveBeenCalled();
    });

    it('runs interactive flow and stores the token on success', async () => {
      const { deps, session, launchWebAuthFlow } = makeDeps();
      launchWebAuthFlow.mockResolvedValueOnce(
        `https://faklnlahkkffdplfebfficecilaghgke.chromiumapp.org/#access_token=abc&expires_in=3600&scope=${encodeURIComponent(DRIVE_SCOPE)}`,
      );
      const auth = createAuth(deps);

      const res = await auth.signIn();
      expect(res).toEqual({ ok: true });
      expect(launchWebAuthFlow).toHaveBeenCalledTimes(1);
      const [call] = launchWebAuthFlow.mock.calls[0]!;
      expect(call.interactive).toBe(true);
      const url = new URL(call.url);
      expect(url.searchParams.get('prompt')).toBe('select_account');
      expect(session.data.get('cloudToken')).toEqual({
        accessToken: 'abc',
        expiresAt: 1_700_000_000_000 + 3600 * 1000,
      });
    });

    it('maps user-cancellation errors to cancelled', async () => {
      for (const msg of [
        'The user did not approve access.',
        'Authorization page could not be loaded: user cancelled',
        'Auth window closed by user',
      ]) {
        const { deps, launchWebAuthFlow } = makeDeps();
        launchWebAuthFlow.mockRejectedValueOnce(new Error(msg));
        const auth = createAuth(deps);

        const res = await auth.signIn();
        expect(res).toEqual({ ok: false, error: 'cancelled', message: msg });
      }
    });

    it('maps other launchWebAuthFlow rejections to failed', async () => {
      const { deps, launchWebAuthFlow } = makeDeps();
      launchWebAuthFlow.mockRejectedValueOnce(new Error('Network error'));
      const auth = createAuth(deps);

      expect(await auth.signIn()).toEqual({
        ok: false,
        error: 'failed',
        message: 'Network error',
      });
    });

    it('returns scopeDenied without storing token when Drive scope was unticked', async () => {
      const { deps, session, launchWebAuthFlow } = makeDeps();
      launchWebAuthFlow.mockResolvedValueOnce(
        'https://faklnlahkkffdplfebfficecilaghgke.chromiumapp.org/#access_token=abc&expires_in=3600&scope=email',
      );
      const auth = createAuth(deps);

      expect(await auth.signIn()).toEqual({ ok: false, error: 'scopeDenied' });
      expect(session.data.has('cloudToken')).toBe(false);
    });
  });

  describe('getAccessToken', () => {
    it('returns a stored valid token without calling identity', async () => {
      const { deps, session, launchWebAuthFlow } = makeDeps();
      session.data.set('cloudToken', {
        accessToken: 'valid-tok',
        expiresAt: 1_700_000_000_000 + 120_000,
      });
      const auth = createAuth(deps);

      expect(await auth.getAccessToken()).toBe('valid-tok');
      expect(launchWebAuthFlow).not.toHaveBeenCalled();
    });

    it('renews silently when token is within 60 seconds of expiry', async () => {
      const { deps, session, local, launchWebAuthFlow } = makeDeps();
      session.data.set('cloudToken', {
        accessToken: 'expiring-tok',
        expiresAt: 1_700_000_000_000 + 59_000,
      });
      local.data.set('cloudAccount', {
        email: 'alice@example.com',
        name: 'Alice',
      });
      launchWebAuthFlow.mockResolvedValueOnce(
        `https://faklnlahkkffdplfebfficecilaghgke.chromiumapp.org/#access_token=fresh-tok&expires_in=3600&scope=${encodeURIComponent(DRIVE_SCOPE)}`,
      );
      const auth = createAuth(deps);

      expect(await auth.getAccessToken()).toBe('fresh-tok');
      expect(launchWebAuthFlow).toHaveBeenCalledTimes(1);
      const [call] = launchWebAuthFlow.mock.calls[0]!;
      expect(call.interactive).toBe(false);
      const url = new URL(call.url);
      expect(url.searchParams.get('prompt')).toBe('none');
      expect(url.searchParams.get('login_hint')).toBe('alice@example.com');
      expect(session.data.get('cloudToken')).toEqual({
        accessToken: 'fresh-tok',
        expiresAt: 1_700_000_000_000 + 3600 * 1000,
      });
    });

    it('returns null without calling identity when there is no stored account', async () => {
      const { deps, launchWebAuthFlow } = makeDeps();
      const auth = createAuth(deps);

      expect(await auth.getAccessToken()).toBeNull();
      expect(launchWebAuthFlow).not.toHaveBeenCalled();
    });

    it('returns null when the silent flow rejects', async () => {
      const { deps, local, launchWebAuthFlow } = makeDeps();
      local.data.set('cloudAccount', {
        email: 'alice@example.com',
        name: 'Alice',
      });
      launchWebAuthFlow.mockRejectedValueOnce(
        new Error('User interaction required'),
      );
      const auth = createAuth(deps);

      expect(await auth.getAccessToken()).toBeNull();
    });

    it('shares one in-flight silent renewal across concurrent calls', async () => {
      const { deps, local, launchWebAuthFlow } = makeDeps();
      local.data.set('cloudAccount', {
        email: 'alice@example.com',
        name: 'Alice',
      });

      let resolveFlow!: (value: string) => void;
      let markFlowStarted!: () => void;
      const flowStarted = new Promise<void>((resolve) => {
        markFlowStarted = resolve;
      });
      launchWebAuthFlow.mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            resolveFlow = resolve;
            markFlowStarted();
          }),
      );
      const auth = createAuth(deps);

      const p1 = auth.getAccessToken();
      const p2 = auth.getAccessToken();
      const p3 = auth.getAccessToken({ forceRefresh: true });

      await flowStarted;
      resolveFlow(
        `https://faklnlahkkffdplfebfficecilaghgke.chromiumapp.org/#access_token=shared-tok&expires_in=3600&scope=${encodeURIComponent(DRIVE_SCOPE)}`,
      );

      expect(await Promise.all([p1, p2, p3])).toEqual([
        'shared-tok',
        'shared-tok',
        'shared-tok',
      ]);
      expect(launchWebAuthFlow).toHaveBeenCalledTimes(1);
    });

    it('renews even when a valid token is cached if forceRefresh is true', async () => {
      const { deps, session, local, launchWebAuthFlow } = makeDeps();
      session.data.set('cloudToken', {
        accessToken: 'old-valid-tok',
        expiresAt: 1_700_000_000_000 + 300_000,
      });
      local.data.set('cloudAccount', {
        email: 'alice@example.com',
        name: 'Alice',
      });
      launchWebAuthFlow.mockResolvedValueOnce(
        `https://faklnlahkkffdplfebfficecilaghgke.chromiumapp.org/#access_token=forced-tok&expires_in=3600&scope=${encodeURIComponent(DRIVE_SCOPE)}`,
      );
      const auth = createAuth(deps);

      expect(await auth.getAccessToken({ forceRefresh: true })).toBe(
        'forced-tok',
      );
      expect(launchWebAuthFlow).toHaveBeenCalledTimes(1);
    });
  });

  describe('account and signOut', () => {
    it('stores and retrieves the account', async () => {
      const { deps } = makeDeps();
      const auth = createAuth(deps);

      expect(await auth.getAccount()).toBeNull();
      await auth.setAccount({ email: 'bob@example.com', name: 'Bob' });
      expect(await auth.getAccount()).toEqual({
        email: 'bob@example.com',
        name: 'Bob',
      });
    });

    it('revokes token with POST no-cors and clears both storage keys', async () => {
      const { deps, session, local, fakeFetch } = makeDeps();
      session.data.set('cloudToken', {
        accessToken: 'revoke-me',
        expiresAt: 1_700_000_100_000,
      });
      local.data.set('cloudAccount', {
        email: 'bob@example.com',
        name: 'Bob',
      });
      const auth = createAuth(deps);

      await auth.signOut();

      expect(fakeFetch).toHaveBeenCalledTimes(1);
      const [url, init] = fakeFetch.mock.calls[0]!;
      expect(String(url)).toBe('https://oauth2.googleapis.com/revoke');
      expect(init?.method).toBe('POST');
      expect(init?.mode).toBe('no-cors');
      expect(String(init?.body)).toBe('token=revoke-me');
      expect(session.data.has('cloudToken')).toBe(false);
      expect(local.data.has('cloudAccount')).toBe(false);
    });

    it('still clears both storage keys when revoke fetch rejects', async () => {
      const { deps, session, local, fakeFetch } = makeDeps();
      session.data.set('cloudToken', {
        accessToken: 'revoke-me',
        expiresAt: 1_700_000_100_000,
      });
      local.data.set('cloudAccount', {
        email: 'bob@example.com',
        name: 'Bob',
      });
      fakeFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      const auth = createAuth(deps);

      await auth.signOut();

      expect(session.data.has('cloudToken')).toBe(false);
      expect(local.data.has('cloudAccount')).toBe(false);
    });
  });
});
