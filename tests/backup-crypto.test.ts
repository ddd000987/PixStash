import { describe, expect, it } from 'vitest';
import {
  base64ToBytes,
  bytesToBase64,
  CONTAINER_MAGIC,
  decryptBytes,
  deriveKey,
  encryptBytes,
  isEncrypted,
  MAX_PBKDF2_ITERATIONS,
  randomBytes,
  SALT_BYTES,
} from '../src/lib/backup/crypto';

const FAST_ITERATIONS = 1000;

describe('backup crypto container', () => {
  it('detects PXSE magic with isEncrypted', () => {
    expect(isEncrypted(new Uint8Array([0x50, 0x58, 0x53, 0x45]))).toBe(true);
    expect(isEncrypted(new Uint8Array([0x50, 0x58, 0x53, 0x45, 1]))).toBe(true);
    expect(isEncrypted(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBe(false);
    expect(isEncrypted(new Uint8Array([0x50, 0x58, 0x53]))).toBe(false);
    expect(isEncrypted(new Uint8Array())).toBe(false);
  });

  it('round-trips plaintext with a password (exact match, no trimming)', async () => {
    const plain = new TextEncoder().encode('hello pixstash secret payload');
    const password = '  my secret pass  ';
    const enc = await encryptBytes(plain, {
      password,
      iterations: FAST_ITERATIONS,
    });

    expect(isEncrypted(enc)).toBe(true);
    expect(enc[4]).toBe(1);

    const dec = await decryptBytes(enc, { password });
    expect(dec.ok).toBe(true);
    if (!dec.ok) return;
    expect(dec.plaintext).toEqual(plain);
    expect(dec.header.kdf).toBe('PBKDF2-SHA256');
    expect(dec.header.iterations).toBe(FAST_ITERATIONS);
    expect(dec.rawKey.length).toBe(32);

    // Trimmed password must fail.
    const trimmed = await decryptBytes(enc, { password: password.trim() });
    expect(trimmed).toEqual({ ok: false, error: 'wrongPassword' });
  });

  it('returns passwordRequired without credentials and wrongPassword on wrong password', async () => {
    const plain = new TextEncoder().encode('data');
    const enc = await encryptBytes(plain, {
      password: 'correct',
      iterations: FAST_ITERATIONS,
    });

    expect(await decryptBytes(enc)).toEqual({
      ok: false,
      error: 'passwordRequired',
    });
    expect(await decryptBytes(enc, { password: 'wrong' })).toEqual({
      ok: false,
      error: 'wrongPassword',
    });
  });

  it('fails when header or ciphertext is tampered (AAD authentication)', async () => {
    const plain = new TextEncoder().encode('authentic payload');
    const enc = await encryptBytes(plain, {
      password: 'pw',
      iterations: FAST_ITERATIONS,
    });

    // Tamper a byte inside the JSON header (e.g. flip a character in header).
    const headerLen = new DataView(enc.buffer).getUint32(5, false);
    const headerJson = new TextDecoder().decode(enc.subarray(9, 9 + headerLen));
    const tamperedHeader = new Uint8Array(enc);
    const iterPos = headerJson.indexOf('1000');
    expect(iterPos).toBeGreaterThan(-1);
    tamperedHeader[9 + iterPos] = '2'.charCodeAt(0);
    expect(await decryptBytes(tamperedHeader, { password: 'pw' })).toEqual({
      ok: false,
      error: 'wrongPassword',
    });

    // Tamper a byte in the ciphertext.
    const tamperedCipher = new Uint8Array(enc);
    tamperedCipher[tamperedCipher.length - 1] =
      tamperedCipher[tamperedCipher.length - 1]! ^ 0xff;
    expect(await decryptBytes(tamperedCipher, { password: 'pw' })).toEqual({
      ok: false,
      error: 'wrongPassword',
    });
  });

  it('supports raw-key encrypt and decrypt and rejects mismatched salt', async () => {
    const salt = randomBytes(SALT_BYTES);
    const rawKey = await deriveKey('pass123', salt, FAST_ITERATIONS);
    const saltB64 = bytesToBase64(salt);
    const keyB64 = bytesToBase64(rawKey);
    const plain = new TextEncoder().encode('raw-key payload');

    const enc = await encryptBytes(plain, {
      salt: saltB64,
      rawKey: keyB64,
      iterations: FAST_ITERATIONS,
    });

    // Decrypt with raw key + matching salt.
    const decKey = await decryptBytes(enc, { salt: saltB64, rawKey: keyB64 });
    expect(decKey.ok).toBe(true);
    if (decKey.ok) {
      expect(decKey.plaintext).toEqual(plain);
    }

    // Decrypt with the original password also works.
    const decPass = await decryptBytes(enc, { password: 'pass123' });
    expect(decPass.ok).toBe(true);
    if (decPass.ok) {
      expect(decPass.plaintext).toEqual(plain);
    }

    // Mismatched salt fails.
    const otherSalt = bytesToBase64(randomBytes(SALT_BYTES));
    expect(
      await decryptBytes(enc, { salt: otherSalt, rawKey: keyB64 }),
    ).toEqual({ ok: false, error: 'wrongPassword' });
  });

  it('uses a new random IV on every encryption', async () => {
    const salt = randomBytes(SALT_BYTES);
    const rawKey = await deriveKey('same', salt, FAST_ITERATIONS);
    const plain = new TextEncoder().encode('same plaintext');

    const enc1 = await encryptBytes(plain, {
      salt,
      rawKey,
      iterations: FAST_ITERATIONS,
    });
    const enc2 = await encryptBytes(plain, {
      salt,
      rawKey,
      iterations: FAST_ITERATIONS,
    });

    const dec1 = await decryptBytes(enc1, { salt, rawKey });
    const dec2 = await decryptBytes(enc2, { salt, rawKey });
    expect(dec1.ok && dec2.ok).toBe(true);
    if (!dec1.ok || !dec2.ok) return;

    expect(dec1.header.salt).toBe(dec2.header.salt);
    expect(dec1.header.iv).not.toBe(dec2.header.iv);
    expect(base64ToBytes(dec1.header.iv).length).toBe(12);
    expect(enc1).not.toEqual(enc2);
  });

  it('returns newerVersion for unknown container version > 1', async () => {
    const future = new Uint8Array(20);
    future.set(CONTAINER_MAGIC, 0);
    future[4] = 2;
    expect(await decryptBytes(future)).toEqual({
      ok: false,
      error: 'newerVersion',
    });
    expect(await decryptBytes(future, { password: 'x' })).toEqual({
      ok: false,
      error: 'newerVersion',
    });
  });

  it('rejects a header asking for too many iterations without deriving', async () => {
    const enc = await encryptBytes(new Uint8Array([1, 2, 3]), {
      iterations: MAX_PBKDF2_ITERATIONS + 1,
      // A raw key skips derivation, so building the file stays fast.
      salt: randomBytes(SALT_BYTES),
      rawKey: randomBytes(32),
    });
    expect(await decryptBytes(enc, { password: 'pw' })).toEqual({
      ok: false,
      error: 'wrongPassword',
    });
  });
});
