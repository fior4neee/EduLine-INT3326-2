import { createHmac } from 'node:crypto';

export interface CdnSigningConfig {
  baseUrl: string;
  keyName: string;
  signingKey: string;
}

// Cloud CDN signed URLs (docs/storage-cdn-iam.md §4).
// The key is a base64url-encoded 128-bit secret from Secret Manager.
// All three settings may be empty during incremental rollout, but never partial.
export function parseCdnConfig(config: CdnSigningConfig): CdnSigningConfig | undefined {
  const { baseUrl, keyName, signingKey } = config;
  if (!baseUrl && !keyName && !signingKey) return undefined;
  if (!baseUrl || !keyName || !signingKey) {
    throw new Error('Configure all three CDN settings or leave all three empty.');
  }

  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error('CDN_MEDIA_BASE_URL must be a valid HTTPS URL.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('CDN_MEDIA_BASE_URL must be HTTPS without credentials, query or fragment.');
  }
  if (!/^[A-Za-z0-9_-]{1,63}$/.test(keyName)) {
    throw new Error('Invalid CDN_SIGNING_KEY_NAME.');
  }
  // Node's base64url decoder is permissive: validate alphabet, length and canonical form.
  const key = Buffer.from(signingKey, 'base64url');
  if (
    !/^[A-Za-z0-9_-]{22}(?:==)?$/.test(signingKey) ||
    key.length !== 16 ||
    key.toString('base64url') !== signingKey.replace(/==$/, '')
  ) {
    throw new Error('CDN_SIGNING_KEY must encode exactly 16 bytes using base64url.');
  }
  return { baseUrl: url.href.replace(/\/+$/, ''), keyName, signingKey };
}

// Sign the exact public URL, including its encoded object path and expiry.
// Do not change the URL after signing or percent-encode Signature padding.
export function signCdnUrl(config: CdnSigningConfig, key: string, ttlSeconds: number): string {
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds <= 0) {
    throw new RangeError('Invalid CDN URL lifetime.');
  }
  const segments = key.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new Error('Invalid media object key.');
  }
  const path = segments.map((segment) => encodeURIComponent(segment)).join('/');
  const expires = Math.floor(Date.now() / 1000) + ttlSeconds;
  const unsignedUrl = `${config.baseUrl}/${path}?Expires=${expires}&KeyName=${config.keyName}`;
  const signature = createHmac('sha1', Buffer.from(config.signingKey, 'base64url'))
    .update(unsignedUrl)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${unsignedUrl}&Signature=${signature}`;
}
