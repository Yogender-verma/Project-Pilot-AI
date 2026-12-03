import 'server-only';
import crypto from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;

export function parseEncryptionKey(rawKey: string | undefined): Buffer {
  const trimmed = rawKey?.trim();
  if (!trimmed) {
    throw new Error('TOKEN_ENCRYPTION_KEY environment variable is required.');
  }

  let keyBuf: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    keyBuf = Buffer.from(trimmed, 'hex');
  } else {
    keyBuf = Buffer.from(trimmed, 'base64');
  }

  if (keyBuf.length !== 32) {
    throw new Error(
      'TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes (64 hex chars or 44-char base64).',
    );
  }

  return keyBuf;
}

export function parsePreviousEncryptionKeys(rawKeys: string | undefined): Buffer[] {
  if (!rawKeys || !rawKeys.trim()) {
    return [];
  }
  return rawKeys
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => parseEncryptionKey(entry));
}

function decryptWithKeyBuffer(iv: Buffer, tag: Buffer, data: Buffer, key: Buffer): string {
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString('utf8');
}

export function encryptToken(plaintext: string, overrideKey?: string): string {
  const key = parseEncryptionKey(overrideKey ?? process.env.TOKEN_ENCRYPTION_KEY);
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptToken(
  payload: string,
  overrideKey?: string,
  previousKeysOverride?: string[],
): string {
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted token format.');
  }
  const [ivB64, tagB64, dataB64] = parts;
  const primaryKey = parseEncryptionKey(overrideKey ?? process.env.TOKEN_ENCRYPTION_KEY);
  const fallbackKeys = previousKeysOverride
    ? previousKeysOverride.map((k) => parseEncryptionKey(k))
    : overrideKey
      ? []
      : parsePreviousEncryptionKeys(process.env.TOKEN_ENCRYPTION_KEYS_PREVIOUS);

  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const data = Buffer.from(dataB64, 'base64');

  const keysToTry = [primaryKey, ...fallbackKeys];
  let lastError: unknown = null;
  for (const key of keysToTry) {
    try {
      return decryptWithKeyBuffer(iv, tag, data, key);
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Failed to decrypt token.');
}

/**
 * Decrypts a token using current or previous keys, and re-encrypts it under the active primary key.
 */
export function rotateEncryptedToken(
  payload: string,
  newKeyOverride?: string,
  previousKeysOverride?: string[],
): string {
  const plaintext = decryptToken(payload, newKeyOverride, previousKeysOverride);
  return encryptToken(plaintext, newKeyOverride);
}

export function signOAuthState(
  payload: Record<string, unknown>,
  overrideKey?: string,
): string {
  const key = parseEncryptionKey(overrideKey ?? process.env.TOKEN_ENCRYPTION_KEY);
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', key).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyOAuthState<T = Record<string, unknown>>(
  token: string,
  overrideKey?: string,
): T {
  const parts = token.split('.');
  if (parts.length !== 2) {
    throw new Error('Invalid OAuth state format.');
  }
  const [encoded, sig] = parts;
  const key = parseEncryptionKey(overrideKey ?? process.env.TOKEN_ENCRYPTION_KEY);
  const expectedSig = crypto.createHmac('sha256', key).update(encoded).digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    throw new Error('Invalid OAuth state signature.');
  }

  const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Record<
    string,
    unknown
  >;
  if (typeof parsed.exp === 'number' && Date.now() > parsed.exp) {
    throw new Error('OAuth state expired.');
  }
  return parsed as T;
}
