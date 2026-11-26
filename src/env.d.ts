/// <reference types="wxt/vite-builder-env" />

interface ImportMetaEnv {
  /** OAuth client id for sign-in and sync (SPEC 13.1, phase 7). */
  readonly WXT_GOOGLE_CLIENT_ID?: string;
}
