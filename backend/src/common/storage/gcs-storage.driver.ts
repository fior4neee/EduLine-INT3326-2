import { Storage } from '@google-cloud/storage';
import { Logger } from '@nestjs/common';
import { parseCdnConfig, signCdnUrl, type CdnSigningConfig } from './cdn-signing';
import type {
  BucketKind,
  SignDownloadOptions,
  SignUploadOptions,
  StorageDriver,
  StoredObject,
  UploadTarget,
} from './storage.types';

// Check the error code returned by Google Cloud Storage.
function hasStatusCode(error: unknown, code: number): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error.code === code || error.code === String(code))
  );
}

// Do not forward raw SDK errors: the global exception filter logs error stacks,
// and StorageService logs deletion errors. SDK details can contain request URLs
// or credentials. Keep only a bounded HTTP error code for troubleshooting.
function storageError(operation: string, error: unknown): Error {
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? error.code
    : undefined;
  const status = (typeof code === 'number' || typeof code === 'string') &&
    /^[45]\d{2}$/.test(String(code)) ? ` (HTTP ${code})` : '';
  return new Error(`GCS ${operation} failed${status}.`);
}

// Build a safe attachment disposition for submission files.
function attachmentDisposition(downloadName?: string): string {
  if (!downloadName) {
    return 'attachment';
  }

  const safeName = downloadName
    .replace(/[\x00-\x1F\x7F]/g, '_')
    .replace(/[/\\]/g, '_')
    .trim() || 'download';

  // ASCII fallback for older clients.
  const fallback = safeName.replace(/[^\x20-\x7E]|["\\]/g, '_');

  // Preserve UTF-8 filenames for modern browsers.
  const utf8Name = Buffer.from(safeName, 'utf8').toString('utf8');
  const encoded = encodeURIComponent(utf8Name).replace(
    /['()*]/g,
    (char) => '%' + char.charCodeAt(0).toString(16).toUpperCase(),
  );

  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

// Cloud Storage driver: M6 implementation (docs/cloud-data-plan.md 6.1–6.2).
// Upload signing, object operations and both download paths are implemented.
// Media download links remain null until Cloud CDN settings are provided.
// Signed PUTs enforce the size limit and prevent overwriting existing live objects.
// Cloud integration and the security checklist still require verification.
//
// What each method must do (docs/storage-cdn-iam.md §3–4), with @google-cloud/storage:
//   signUpload   → V4 signed PUT URL, Content-Type included in the signature, TTL as given;
//                  return all signed headers the browser must send, including Content-Type.
//                  Use x-goog-content-length-range for maxBytes and x-goog-if-generation-match
//                  to prevent overwriting an existing live object.
//   stat         → object metadata: size and contentType; null if it does not exist.
//   readStart    → download bytes 0..n-1 (range read) for the file-signature check.
//   signDownload → media: Cloud CDN signed URL (video TTL ≥ 2 h); submissions: V4 signed GET
//                  with response-content-disposition=attachment when downloadName is set.
//   delete       → delete the object; ignore "not found".
// Buckets: STORAGE_MEDIA_BUCKET and STORAGE_SUBMISSIONS_BUCKET (see env.validation.ts).
export class GcsStorageDriver implements StorageDriver {
  readonly name = 'gcs';
  private readonly logger = new Logger('GcsStorage');
  private warned = false;
  private readonly cdn?: CdnSigningConfig;

  constructor(
    private readonly buckets: Record<BucketKind, string>,
    private readonly storage: Storage = new Storage(),
    cdn?: CdnSigningConfig,
  ) {
    this.cdn = cdn ? parseCdnConfig(cdn) : undefined;
  }

  // Map a logical bucket and object key to a GCS file.
  private getFile(bucket: BucketKind, key: string) {
    return this.storage.bucket(this.buckets[bucket]).file(key);
  }

  async signUpload(bucket: BucketKind, key: string, opts: SignUploadOptions): Promise<UploadTarget> {
    if (!Number.isSafeInteger(opts.maxBytes) || opts.maxBytes < 1) {
      throw new RangeError('Invalid upload size limit.');
    }
    const expiresAt = new Date(
      Date.now() + opts.ttlSeconds * 1000,
    );
    // Require a new object and enforce the byte limit at GCS before /complete.
    // The API still verifies the actual size, type and file signature at /complete.
    // The browser must send these exact headers (storage.types.ts).
    const extensionHeaders = {
      'x-goog-if-generation-match': '0',
      'x-goog-content-length-range': `1,${opts.maxBytes}`,
    };
    try {
      const [uploadUrl] = await this.getFile(bucket, key).getSignedUrl({
        version: 'v4',
        action: 'write',
        expires: expiresAt,
        contentType: opts.contentType,
        extensionHeaders,
      });

      return {
        uploadUrl,
        method: 'PUT',
        headers: {
          'Content-Type': opts.contentType,
          ...extensionHeaders,
        },
        expiresAt,
      };
    } catch (error) {
      throw storageError('upload signing', error);
    }
  }

  async stat(bucket: BucketKind, key: string): Promise<StoredObject | null> {
    const metadata = await (async () => {
      try {
        const [result] = await this.getFile(bucket, key).getMetadata();
        return result;
      } catch (error) {
        if (hasStatusCode(error, 404)) {
          return null;
        }
        throw storageError('metadata lookup', error);
      }
    })();
    if (!metadata) return null;

    const sizeBytes = Number(metadata.size);
    if (
      metadata.size == null ||
      !Number.isSafeInteger(sizeBytes) ||
      sizeBytes < 0
    ) {
      throw new Error('Invalid GCS object size metadata.');
    }
    return {
      sizeBytes,
      contentType: metadata.contentType ?? '',
    };
  }

  async readStart(bucket: BucketKind, key: string, bytes: number): Promise<Buffer> {
    if (!Number.isSafeInteger(bytes) || bytes < 0) {
      throw new RangeError('Invalid number of bytes.');
    }

    if (bytes === 0) {
      return Buffer.alloc(0);
    }

    try {
      const [buffer] = await this.getFile(bucket, key).download({
        start: 0,
        end: bytes - 1,
        validation: false,
        decompress: false,
      });

      return buffer;
    } catch (error) {
      // An empty object may return an unsatisfiable range.
      if (hasStatusCode(error, 416)) {
        return Buffer.alloc(0);
      }

      throw storageError('range read', error);
    }
  }

  async signDownload(bucket: BucketKind, key: string, opts: SignDownloadOptions): Promise<string | null> {
    // Lesson media must be served through Cloud CDN.
    // No direct GCS fallback: the media bucket stays private.
    if (bucket === 'media') {
      if (!this.cdn) {
        if (!this.warned) {
          this.warned = true;
          this.logger.warn('Cloud CDN signing is not configured yet.');
        }

        return null;
      }

      return signCdnUrl(this.cdn, key, opts.ttlSeconds);
    }

    // Submission files are private and must not go through CDN.
    const expiresAt = new Date(
      Date.now() + opts.ttlSeconds * 1000,
    );

    try {
      const [downloadUrl] = await this.getFile(bucket, key).getSignedUrl({
        version: 'v4',
        action: 'read',
        expires: expiresAt,
        responseDisposition: attachmentDisposition(opts.downloadName),
      });
      return downloadUrl;
    } catch (error) {
      throw storageError('download signing', error);
    }
  }

  async delete(bucket: BucketKind, key: string): Promise<void> {
    try {
      await this.getFile(bucket, key).delete();
    } catch (error) {
      // Deleting an already missing object is a successful operation.
      if (hasStatusCode(error, 404)) {
        return;
      }

      throw storageError('deletion', error);
    }
  }
}