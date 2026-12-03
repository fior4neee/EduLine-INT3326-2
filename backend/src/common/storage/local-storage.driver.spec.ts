import * as path from 'node:path';
import { LocalStorageDriver } from './local-storage.driver';

describe('LocalStorageDriver', () => {
  // The default STORAGE_LOCAL_DIR is "uploads". Express's res.sendFile refuses a
  // relative path, which made every local download answer 500 (found in the
  // week 10 demo check; the integration tests use an absolute temp folder).
  it('serves files from an absolute path even when the folder is relative', () => {
    const driver = new LocalStorageDriver('uploads', 'http://localhost:8000/api/v1', 'x'.repeat(48));
    const file = driver.filePath('submissions', 'assignments/4/user/file.pdf');
    expect(path.isAbsolute(file)).toBe(true);
    expect(file).toBe(path.resolve('uploads', 'submissions', 'assignments', '4', 'user', 'file.pdf'));
  });
});
