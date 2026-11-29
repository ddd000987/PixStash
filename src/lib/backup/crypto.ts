// Password-based encryption container for backups and publications.
// See docs/SPEC.md section 8.5. WebCrypto only, no external dependencies.

export const CONTAINER_MAGIC = new Uint8Array([0x50, 0x58, 0x53, 0x45]); // "PXSE"
export const CONTAINER_VERSION = 1;
export const PBKDF2_ITERATIONS = 600_000;
/** Files asking for more iterations are rejected, so a crafted header cannot stall the worker. */
export const MAX_PBKDF2_ITERATIONS = 10_000_000;
export const SALT_BYTES = 16;
export const IV_BYTES = 12;
export const KEY_BYTES = 32;

const HEADER_PREFIX_BYTES = 9; // 4 magic + 1 version + 4 header length
const GCM_TAG_BYTES = 16;

export interface ContainerHeader {
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  /** Base64-encoded 16-byte salt. */
  salt: string;
  /** Base64-encoded 12-byte AES-GCM IV. */
  iv: string;
}

export type EncryptKeyInput =
  | { password: string; iterations?: number }
  | { salt: Uint8Array | string; rawKey: Uint8Array | string; iterations?: number };

export type DecryptKeyInput =
  | { password: string }
  | { salt: Uint8Array | string; rawKey: Uint8Array | string };

export type DecryptError = 'passwordRequired' | 'wrongPassword' | 'newerVersion';

export type DecryptResult =
  | {
      ok: true;
      plaintext: Uint8Array;
      header: ContainerHeader;
      rawKey: Uint8Array;
    }
  | { ok: false; error: DecryptError };

export function toBufferSource(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes as Uint8Array<ArrayBuffer>;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  crypto.getRandomValues(out);
  return out;
}

/** True when the bytes start with the PixStash encrypted container magic `PXSE`. */
export function isEncrypted(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === CONTAINER_MAGIC[0] &&
    bytes[1] === CONTAINER_MAGIC[1] &&
    bytes[2] === CONTAINER_MAGIC[2] &&
    bytes[3] === CONTAINER_MAGIC[3]
  );
}

/** Derive a raw 32-byte AES-256 key using PBKDF2-SHA256. */
export async function deriveKey(
  password: string,
  salt: Uint8Array,
  iterations: number = PBKDF2_ITERATIONS,
): Promise<Uint8Array> {
  const passwordBytes = new TextEncoder().encode(password);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    toBufferSource(passwordBytes),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: toBufferSource(salt),
      iterations,
    },
    keyMaterial,
    KEY_BYTES * 8,
  );
  return new Uint8Array(bits);
}

function asBytes(value: Uint8Array | string): Uint8Array {
  return typeof value === 'string' ? base64ToBytes(value) : value;
}

function asBase64(value: Uint8Array | string): string {
  return typeof value === 'string' ? value : bytesToBase64(value);
}

/** Encrypt plaintext bytes into the `PXSE` v1 container format. */
export async function encryptBytes(
  plain: Uint8Array,
  input: EncryptKeyInput,
): Promise<Uint8Array> {
  const iterations = input.iterations ?? PBKDF2_ITERATIONS;
  let saltBytes: Uint8Array;
  let rawKeyBytes: Uint8Array;

  if ('password' in input) {
    saltBytes = randomBytes(SALT_BYTES);
    rawKeyBytes = await deriveKey(input.password, saltBytes, iterations);
  } else {
    saltBytes = asBytes(input.salt);
    rawKeyBytes = asBytes(input.rawKey);
  }

  const ivBytes = randomBytes(IV_BYTES);
  const header: ContainerHeader = {
    kdf: 'PBKDF2-SHA256',
    iterations,
    salt: bytesToBase64(saltBytes),
    iv: bytesToBase64(ivBytes),
  };
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));

  const prefix = new Uint8Array(HEADER_PREFIX_BYTES + headerBytes.length);
  prefix.set(CONTAINER_MAGIC, 0);
  prefix[4] = CONTAINER_VERSION;
  new DataView(prefix.buffer).setUint32(5, headerBytes.length, false);
  prefix.set(headerBytes, HEADER_PREFIX_BYTES);

  const aesKey = await crypto.subtle.importKey(
    'raw',
    toBufferSource(rawKeyBytes),
    { name: 'AES-GCM' },
    false,
    ['encrypt'],
  );
  const cipherBuf = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toBufferSource(ivBytes),
      additionalData: toBufferSource(prefix),
    },
    aesKey,
    toBufferSource(plain),
  );
  const ciphertext = new Uint8Array(cipherBuf);

  const out = new Uint8Array(prefix.length + ciphertext.length);
  out.set(prefix, 0);
  out.set(ciphertext, prefix.length);
  return out;
}

interface ParsedContainer {
  header: ContainerHeader;
  saltBytes: Uint8Array;
  ivBytes: Uint8Array;
  aad: Uint8Array;
  ciphertext: Uint8Array;
}

function parseContainer(
  bytes: Uint8Array,
): { ok: true; container: ParsedContainer } | { ok: false; error: DecryptError } {
  if (!isEncrypted(bytes) || bytes.length < HEADER_PREFIX_BYTES) {
    return { ok: false, error: 'wrongPassword' };
  }

  const version = bytes[4]!;
  if (version > CONTAINER_VERSION) {
    return { ok: false, error: 'newerVersion' };
  }
  if (version !== CONTAINER_VERSION) {
    return { ok: false, error: 'wrongPassword' };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLen = view.getUint32(5, false);
  const ciphertextOffset = HEADER_PREFIX_BYTES + headerLen;
  if (
    headerLen === 0 ||
    ciphertextOffset > bytes.length ||
    bytes.length - ciphertextOffset < GCM_TAG_BYTES
  ) {
    return { ok: false, error: 'wrongPassword' };
  }

  let parsed: unknown;
  try {
    const headerText = new TextDecoder('utf-8', { fatal: true }).decode(
      bytes.subarray(HEADER_PREFIX_BYTES, ciphertextOffset),
    );
    parsed = JSON.parse(headerText);
  } catch {
    return { ok: false, error: 'wrongPassword' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'wrongPassword' };
  }
  const rec = parsed as Record<string, unknown>;
  if (
    rec.kdf !== 'PBKDF2-SHA256' ||
    typeof rec.iterations !== 'number' ||
    !Number.isInteger(rec.iterations) ||
    rec.iterations < 1 ||
    rec.iterations > MAX_PBKDF2_ITERATIONS ||
    typeof rec.salt !== 'string' ||
    rec.salt.length === 0 ||
    typeof rec.iv !== 'string' ||
    rec.iv.length === 0
  ) {
    return { ok: false, error: 'wrongPassword' };
  }

  let saltBytes: Uint8Array;
  let ivBytes: Uint8Array;
  try {
    saltBytes = base64ToBytes(rec.salt);
    ivBytes = base64ToBytes(rec.iv);
  } catch {
    return { ok: false, error: 'wrongPassword' };
  }

  if (saltBytes.length === 0 || ivBytes.length !== IV_BYTES) {
    return { ok: false, error: 'wrongPassword' };
  }

  return {
    ok: true,
    container: {
      header: {
        kdf: 'PBKDF2-SHA256',
        iterations: rec.iterations,
        salt: rec.salt,
        iv: rec.iv,
      },
      saltBytes,
      ivBytes,
      aad: bytes.subarray(0, ciphertextOffset),
      ciphertext: bytes.subarray(ciphertextOffset),
    },
  };
}

/** Decrypt a `PXSE` container using a password or a stored `{ salt, rawKey }`. */
export async function decryptBytes(
  bytes: Uint8Array,
  input?: DecryptKeyInput,
): Promise<DecryptResult> {
  const parsed = parseContainer(bytes);
  if (!parsed.ok) {
    return parsed;
  }

  if (!input) {
    return { ok: false, error: 'passwordRequired' };
  }

  const { header, saltBytes, ivBytes, aad, ciphertext } = parsed.container;

  let rawKeyBytes: Uint8Array;
  if ('password' in input) {
    try {
      rawKeyBytes = await deriveKey(input.password, saltBytes, header.iterations);
    } catch {
      return { ok: false, error: 'wrongPassword' };
    }
  } else {
    const expectedSalt = asBase64(input.salt);
    if (header.salt !== expectedSalt) {
      return { ok: false, error: 'wrongPassword' };
    }
    try {
      rawKeyBytes = asBytes(input.rawKey);
    } catch {
      return { ok: false, error: 'wrongPassword' };
    }
    if (rawKeyBytes.length !== KEY_BYTES) {
      return { ok: false, error: 'wrongPassword' };
    }
  }

  try {
    const aesKey = await crypto.subtle.importKey(
      'raw',
      toBufferSource(rawKeyBytes),
      { name: 'AES-GCM' },
      false,
      ['decrypt'],
    );
    const plainBuf = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toBufferSource(ivBytes),
        additionalData: toBufferSource(aad),
      },
      aesKey,
      toBufferSource(ciphertext),
    );
    return {
      ok: true,
      plaintext: new Uint8Array(plainBuf),
      header,
      rawKey: rawKeyBytes,
    };
  } catch {
    return { ok: false, error: 'wrongPassword' };
  }
}
