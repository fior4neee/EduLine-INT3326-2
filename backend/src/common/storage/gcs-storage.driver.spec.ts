import type { Storage } from '@google-cloud/storage';
import { parseCdnConfig } from './cdn-signing';
import { GcsStorageDriver } from './gcs-storage.driver';

describe('GcsStorageDriver', () => {
  let driver: GcsStorageDriver;

  const buckets = {
    media: 'test-media',
    submissions: 'test-submissions',
  };

  const mockFile = {
    getMetadata: jest.fn(),
    download: jest.fn(),
    delete: jest.fn(),
    getSignedUrl: jest.fn(),
  };

  const mockBucket = {
    file: jest.fn(),
  };

  const mockStorage = {
    bucket: jest.fn(),
  };

  beforeEach(() => {
    jest.resetAllMocks();

    mockBucket.file.mockReturnValue(mockFile);
    mockStorage.bucket.mockReturnValue(mockBucket);

    driver = new GcsStorageDriver(
      buckets,
      mockStorage as unknown as Storage,
    );
  });

  // Verify V4 signed upload URLs.
  describe('signUpload', () => {
    const now = 1760000000000;

    beforeEach(() => {
      jest.spyOn(Date, 'now').mockReturnValue(now);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('creates a V4 signed PUT URL for media', async () => {
      const url = 'https://example.test/signed-upload';
      mockFile.getSignedUrl.mockResolvedValue([url]);

      const expiresAt = new Date(now + 900 * 1000);

      await expect(
        driver.signUpload('media', 'demo.pdf', {
          contentType: 'application/pdf',
          maxBytes: 100 * 1024 * 1024,
          ttlSeconds: 900,
        }),
      ).resolves.toEqual({
        uploadUrl: url,
        method: 'PUT',
        headers: {
          'Content-Type': 'application/pdf',
          'x-goog-if-generation-match': '0',
          'x-goog-content-length-range': `1,${100 * 1024 * 1024}`,
        },
        expiresAt,
      });

      expect(mockStorage.bucket).toHaveBeenCalledWith(
        'test-media',
      );

      expect(mockBucket.file).toHaveBeenCalledWith(
        'demo.pdf',
      );

      expect(mockFile.getSignedUrl).toHaveBeenCalledWith({
        version: 'v4',
        action: 'write',
        expires: expiresAt,
        contentType: 'application/pdf',
        extensionHeaders: {
          'x-goog-if-generation-match': '0',
          'x-goog-content-length-range': `1,${100 * 1024 * 1024}`,
        },
      });
    });

    it('uses the submissions bucket for assignment files', async () => {
      mockFile.getSignedUrl.mockResolvedValue([
        'https://example.test/submission-upload',
      ]);

      const result = await driver.signUpload('submissions', 'answer.pdf', {
        contentType: 'application/pdf',
        maxBytes: 100 * 1024 * 1024,
        ttlSeconds: 900,
      });

      expect(mockStorage.bucket).toHaveBeenCalledWith(
        'test-submissions',
      );

      expect(mockBucket.file).toHaveBeenCalledWith(
        'answer.pdf',
      );
      expect(result.headers).toEqual({
        'Content-Type': 'application/pdf',
        'x-goog-if-generation-match': '0',
        'x-goog-content-length-range': `1,${100 * 1024 * 1024}`,
      });
      expect(mockFile.getSignedUrl).toHaveBeenCalledWith(
        expect.objectContaining({ extensionHeaders: {
          'x-goog-if-generation-match': '0',
          'x-goog-content-length-range': `1,${100 * 1024 * 1024}`,
        } }),
      );
    });

    it('uses the supplied content type and TTL', async () => {
      mockFile.getSignedUrl.mockResolvedValue([
        'https://example.test/video-upload',
      ]);

      const result = await driver.signUpload(
        'media',
        'video.mp4',
        {
          contentType: 'video/mp4',
          maxBytes: 200 * 1024 * 1024,
          ttlSeconds: 600,
        },
      );

      expect(result.headers).toEqual({
        'Content-Type': 'video/mp4',
        'x-goog-if-generation-match': '0',
        'x-goog-content-length-range': `1,${200 * 1024 * 1024}`,
      });

      expect(result.expiresAt).toEqual(
        new Date(now + 600 * 1000),
      );

      expect(mockFile.getSignedUrl).toHaveBeenCalledWith({
        version: 'v4',
        action: 'write',
        expires: new Date(now + 600 * 1000),
        contentType: 'video/mp4',
        extensionHeaders: {
          'x-goog-if-generation-match': '0',
          'x-goog-content-length-range': `1,${200 * 1024 * 1024}`,
        },
      });
    });

    it('sanitizes URL signing errors', async () => {
      const error = Object.assign(new Error('https://example.test/?X-Goog-Signature=fake-secret'), { code: 403 });

      mockFile.getSignedUrl.mockRejectedValue(error);

      await expect(
        driver.signUpload('media', 'demo.pdf', {
          contentType: 'application/pdf',
          maxBytes: 100 * 1024 * 1024,
          ttlSeconds: 900,
        }),
      ).rejects.toMatchObject({ message: 'GCS upload signing failed (HTTP 403).' });
    });

    it('rejects invalid size limits before calling the SDK', async () => {
      for (const maxBytes of [0, -1, 1.5, NaN, Infinity]) {
        await expect(driver.signUpload('media', 'demo.pdf', {
          contentType: 'application/pdf', maxBytes, ttlSeconds: 900,
        })).rejects.toThrow('Invalid upload size limit.');
      }
      expect(mockStorage.bucket).not.toHaveBeenCalled();
      expect(mockFile.getSignedUrl).not.toHaveBeenCalled();
    });
  });

  // Verify private submission download URLs.
  describe('signDownload', () => {
    const now = 1760000000000;

    beforeEach(() => {
      jest.spyOn(Date, 'now').mockReturnValue(now);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('creates a V4 signed GET URL for submissions', async () => {
      const url = 'https://example.test/submission-download';
      mockFile.getSignedUrl.mockResolvedValue([url]);

      await expect(
        driver.signDownload('submissions', 'answer.pdf', {
          ttlSeconds: 300,
          downloadName: 'answer.pdf',
        }),
      ).resolves.toBe(url);

      expect(mockStorage.bucket).toHaveBeenCalledWith(
        'test-submissions',
      );

      expect(mockBucket.file).toHaveBeenCalledWith(
        'answer.pdf',
      );

      expect(mockFile.getSignedUrl).toHaveBeenCalledWith({
        version: 'v4',
        action: 'read',
        expires: new Date(now + 300 * 1000),
        responseDisposition:
          "attachment; filename=\"answer.pdf\"; filename*=UTF-8''answer.pdf",
      });
    });

    it('preserves UTF-8 download filenames', async () => {
      mockFile.getSignedUrl.mockResolvedValue([
        'https://example.test/download',
      ]);

      const downloadName = 'Bài tập tuần 6.pdf';

      await driver.signDownload('submissions', 'answer.pdf', {
        ttlSeconds: 300,
        downloadName,
      });

      expect(mockFile.getSignedUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          responseDisposition: expect.stringContaining(
            "filename*=UTF-8''" + encodeURIComponent(downloadName),
          ),
        }),
      );
    });

    it('sanitizes unsafe characters in download filenames', async () => {
      mockFile.getSignedUrl.mockResolvedValue([
        'https://example.test/download',
      ]);

      await driver.signDownload('submissions', 'answer.pdf', {
        ttlSeconds: 300,
        downloadName: 'bad\r\n"name.pdf',
      });

      const options = mockFile.getSignedUrl.mock.calls[0][0];

      expect(options.responseDisposition).not.toMatch(/[\r\n]/);

      expect(options.responseDisposition).toContain(
        'filename="bad___name.pdf"',
      );
    });

    it('forces attachment without a download filename', async () => {
      mockFile.getSignedUrl.mockResolvedValue([
        'https://example.test/download',
      ]);

      await driver.signDownload('submissions', 'answer.pdf', {
        ttlSeconds: 300,
      });

      expect(mockFile.getSignedUrl).toHaveBeenCalledWith({
        version: 'v4',
        action: 'read',
        expires: new Date(now + 300 * 1000),
        responseDisposition: 'attachment',
      });
    });

    it('does not bypass CDN for media downloads', async () => {
      await expect(
        driver.signDownload('media', 'video.mp4', {
          ttlSeconds: 7200,
        }),
      ).resolves.toBeNull();

      expect(mockFile.getSignedUrl).not.toHaveBeenCalled();
    });

    it('sanitizes download signing errors', async () => {
      const error = new Error('Bearer fake-token; Signature=fake-secret');

      mockFile.getSignedUrl.mockRejectedValue(error);

      await expect(
        driver.signDownload('submissions', 'answer.pdf', {
          ttlSeconds: 300,
        }),
      ).rejects.toMatchObject({ message: 'GCS download signing failed.' });
    });
  });

  // Verify CDN signatures independently of Google Cloud credentials or network.
  describe('Cloud CDN media signing', () => {
    const config = {
      baseUrl: 'https://cdn.example.test/media/',
      keyName: 'test-key',
      // Public test fixture: bytes 0..15. Never use this key in production.
      signingKey: 'AAECAwQFBgcICQoLDA0ODw==',
    };

    beforeEach(() => {
      jest.spyOn(Date, 'now').mockReturnValue(1760000000000);
      driver = new GcsStorageDriver(buckets, mockStorage as unknown as Storage, config);
    });
    afterEach(() => { jest.restoreAllMocks(); });

    it('matches a fixed HMAC-SHA1 test vector and preserves signature padding', async () => {
      await expect(driver.signDownload('media', 'courses/1/video.mp4', { ttlSeconds: 7200 }))
        .resolves.toBe('https://cdn.example.test/media/courses/1/video.mp4?Expires=1760007200&KeyName=test-key&Signature=qapn-29AIWX3WCBS7NoI4cK-3YM=');
      expect(mockStorage.bucket).not.toHaveBeenCalled();
      expect(mockFile.getSignedUrl).not.toHaveBeenCalled();
    });

    it('encodes object path segments and uses the PDF lifetime', async () => {
      const url = await driver.signDownload('media', 'courses/1/bài tập #1.pdf', { ttlSeconds: 600 });
      expect(url).toMatch(/^https:\/\/cdn\.example\.test\/media\/courses\/1\/b%C3%A0i%20t%E1%BA%ADp%20%231\.pdf\?Expires=1760000600&KeyName=test-key&Signature=[A-Za-z0-9_-]{27}=$/);
    });

    it('changes the signature when the object path changes', async () => {
      const a = await driver.signDownload('media', 'a.pdf', { ttlSeconds: 600 });
      const b = await driver.signDownload('media', 'b.pdf', { ttlSeconds: 600 });
      expect(new URL(a!).searchParams.get('Signature')).not.toEqual(new URL(b!).searchParams.get('Signature'));
    });

    it('keeps submission downloads on GCS even when CDN is configured', async () => {
      mockFile.getSignedUrl.mockResolvedValue(['https://example.test/submission']);
      await expect(driver.signDownload('submissions', 'answer.pdf', { ttlSeconds: 300 }))
        .resolves.toBe('https://example.test/submission');
      expect(mockStorage.bucket).toHaveBeenCalledWith('test-submissions');
      expect(mockFile.getSignedUrl).toHaveBeenCalledWith(expect.objectContaining({ version: 'v4', action: 'read' }));
    });

    it('rejects invalid media object paths', async () => {
      await expect(driver.signDownload('media', '../secret.pdf', { ttlSeconds: 600 })).rejects.toThrow('Invalid media object key.');
    });

    it('rejects invalid CDN lifetimes', async () => {
      await expect(driver.signDownload('media', 'demo.pdf', { ttlSeconds: 0 })).rejects.toThrow(RangeError);
    });

    it('allows all-empty configuration but rejects partial configuration', () => {
      expect(parseCdnConfig({ baseUrl: '', keyName: '', signingKey: '' })).toBeUndefined();
      expect(() => parseCdnConfig({ ...config, signingKey: '' })).toThrow('Configure all three CDN settings');
    });

    it('validates HTTPS, key names and the 16-byte base64url secret', () => {
      expect(() => parseCdnConfig({ ...config, baseUrl: 'http://cdn.example.test/media' })).toThrow('HTTPS');
      expect(() => parseCdnConfig({ ...config, baseUrl: 'https://cdn.example.test/media?x=1' })).toThrow('HTTPS');
      expect(() => parseCdnConfig({ ...config, keyName: 'bad key' })).toThrow('CDN_SIGNING_KEY_NAME');
      expect(() => parseCdnConfig({ ...config, signingKey: 'not-a-valid-key' })).toThrow('CDN_SIGNING_KEY');
      expect(parseCdnConfig({ ...config, signingKey: config.signingKey.replace(/==$/, '') })).toBeDefined();
    });
  });

  // Verify object metadata and missing-object handling.
  describe('stat', () => {
    it('returns object size and content type', async () => {
      mockFile.getMetadata.mockResolvedValue([
        {
          size: '1024',
          contentType: 'application/pdf',
        },
      ]);

      await expect(
        driver.stat('media', 'demo.pdf'),
      ).resolves.toEqual({
        sizeBytes: 1024,
        contentType: 'application/pdf',
      });

      expect(mockStorage.bucket).toHaveBeenCalledWith(
        'test-media',
      );

      expect(mockBucket.file).toHaveBeenCalledWith(
        'demo.pdf',
      );
    });

    it('uses the submissions bucket', async () => {
      mockFile.getMetadata.mockResolvedValue([
        {
          size: '256',
          contentType: 'application/pdf',
        },
      ]);

      await driver.stat('submissions', 'answer.pdf');

      expect(mockStorage.bucket).toHaveBeenCalledWith(
        'test-submissions',
      );
    });

    it('returns null when the object does not exist', async () => {
      mockFile.getMetadata.mockRejectedValue({
        code: 404,
      });

      await expect(
        driver.stat('media', 'missing.pdf'),
      ).resolves.toBeNull();
    });

    it('sanitizes permission errors while retaining the HTTP code', async () => {
      const error = { code: 403, message: 'Bearer fake-token' };

      mockFile.getMetadata.mockRejectedValue(error);

      await expect(
        driver.stat('media', 'demo.pdf'),
      ).rejects.toMatchObject({ message: 'GCS metadata lookup failed (HTTP 403).' });
    });

    it('rejects invalid size metadata', async () => {
      mockFile.getMetadata.mockResolvedValue([
        {
          size: 'invalid',
          contentType: 'application/pdf',
        },
      ]);

      await expect(
        driver.stat('media', 'demo.pdf'),
      ).rejects.toThrow(
        'Invalid GCS object size metadata.',
      );
    });
  });

  // Verify range reads used for file-signature validation.
  describe('readStart', () => {
    it('downloads only the requested byte range', async () => {
      const bytes = Buffer.from('%PDF-');

      mockFile.download.mockResolvedValue([bytes]);

      await expect(
        driver.readStart('media', 'demo.pdf', 5),
      ).resolves.toEqual(bytes);

      expect(mockFile.download).toHaveBeenCalledWith({
        start: 0,
        end: 4,
        validation: false,
        decompress: false,
      });
    });

    it('returns an empty buffer for zero bytes', async () => {
      await expect(
        driver.readStart('media', 'demo.pdf', 0),
      ).resolves.toEqual(Buffer.alloc(0));

      expect(mockFile.download).not.toHaveBeenCalled();
    });

    it('rejects invalid negative byte counts', async () => {
      await expect(
        driver.readStart('media', 'demo.pdf', -1),
      ).rejects.toThrow(RangeError);
    });

    it('handles an empty object range response', async () => {
      mockFile.download.mockRejectedValue({
        code: 416,
      });

      await expect(
        driver.readStart('media', 'empty.pdf', 5),
      ).resolves.toEqual(Buffer.alloc(0));
    });

    it('sanitizes SDK range-read errors', async () => {
      mockFile.download.mockRejectedValue(Object.assign(
        new Error('Bearer fake-token; Signature=fake-secret'), { code: '503' },
      ));
      const result = driver.readStart('media', 'demo.pdf', 5);
      await expect(result).rejects.toMatchObject({ message: 'GCS range read failed (HTTP 503).' });
      await expect(result).rejects.not.toHaveProperty('cause');
      await expect(result).rejects.toHaveProperty('stack', expect.not.stringContaining('fake-secret'));
    });
  });

  // Verify deletion and idempotent missing-object handling.
  describe('delete', () => {
    it('deletes the requested object', async () => {
      mockFile.delete.mockResolvedValue(undefined);

      await expect(
        driver.delete('media', 'demo.pdf'),
      ).resolves.toBeUndefined();

      expect(mockFile.delete).toHaveBeenCalledTimes(1);
    });

    it('ignores a missing object', async () => {
      mockFile.delete.mockRejectedValue({
        code: 404,
      });

      await expect(
        driver.delete('media', 'missing.pdf'),
      ).resolves.toBeUndefined();
    });

    it('sanitizes other storage errors', async () => {
      const error = { code: 500, message: 'Signature=fake-secret' };

      mockFile.delete.mockRejectedValue(error);

      await expect(
        driver.delete('media', 'demo.pdf'),
      ).rejects.toMatchObject({ message: 'GCS deletion failed (HTTP 500).' });
    });
  });
});