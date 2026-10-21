import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Env } from '../../platform/env';
import { LocalDocumentStorage } from './document-storage';

const companyId = '0197a5b0-0000-7000-8000-000000000001';

describe('LocalDocumentStorage', () => {
  let root: string;
  let storage: LocalDocumentStorage;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'documents-'));
    storage = new LocalDocumentStorage({ DOCUMENT_DIR: root } as Env);
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it('leaves no half of a file behind when writing fails', async () => {
    // Node writes the parts one by one, so the first one is on the disk when the second fails.
    async function* halfway() {
      yield Buffer.from('%PDF-1.7');
      throw new Error('the disk is full');
    }
    const saving = storage.save(companyId, halfway() as unknown as Buffer);
    await expect(saving).rejects.toThrow('the disk is full');
    expect(await readdir(join(root, companyId))).toEqual([]);
  });

  it('forgets a file once it is removed, and does not mind a second time', async () => {
    const key = await storage.save(companyId, Buffer.from('%PDF-1.7'));
    await storage.remove(key);
    await storage.remove(key);
    await expect(storage.open(key)).rejects.toThrow('ENOENT');
  });

  it.each(['../secret', `${companyId}/../../secret`, companyId, ''])(
    'does not look for %j',
    async (key) => {
      await expect(storage.open(key)).rejects.toThrow('not a key');
    },
  );
});
