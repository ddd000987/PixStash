# Google Cloud setup

Importing or subscribing from a public Google Drive link needs **no setup**: PixStash downloads public files from Drive's direct download URL (see `docs/SPEC.md` 13.2).

Sign-in, library sync and publishing (phases 7–8) need one Google Cloud project, created once by the developer. End users never see it; they only click "Sign in with Google". The value goes into `.env.local` (copy `.env.example`); it is not committed.

## 1. Project and Drive API

1. Open <https://console.cloud.google.com/> and create a project, e.g. `PixStash`.
2. APIs & Services → Library → **Google Drive API** → Enable.

## 2. OAuth client (phase 7: sign-in, sync, publishing)

1. APIs & Services → OAuth consent screen: user type **External**, app name `PixStash`, support e-mail, developer contact.
2. Data access / Scopes: add only `https://www.googleapis.com/auth/drive.file` (non-sensitive, no security assessment needed).
3. Audience: while testing, add your own Google accounts as test users; publish the app to "In production" before release.
4. Credentials → Create credentials → **OAuth client ID** → type **Web application**. Authorized redirect URIs:
   - Development builds and the zips published on GitHub (`npm run dev`, `npm run build`, `npm run zip`; the id is fixed by the manifest `key` in `wxt.config.ts`): `https://faklnlahkkffdplfebfficecilaghgke.chromiumapp.org/`
   - Chrome Web Store release (`npm run zip:store`, no `key`; the id is assigned by the store): `https://nddnkldjgdfoelimbkeibhiediakbigp.chromiumapp.org/`
   - An Edge Add-ons release would get its own id and need its own redirect URI. PixStash is not published there.
5. Put the client id in `.env.local`:

   ```
   WXT_GOOGLE_CLIENT_ID=1234-abc.apps.googleusercontent.com
   ```

## Testing a public link

Upload a PixStash export to Drive → Share → General access: **Anyone with the link** (Viewer) → Copy link, then use "Import from link" in PixStash.
