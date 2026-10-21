import { randomUUID } from 'node:crypto';
import { mkdir, open, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { Inject, Injectable } from '@nestjs/common';
import { ENV, type Env } from '../../platform/env';

/**
 * Keeps the bytes of documents. It does not know whose they are or who may see them, so ask
 * `DocumentsService` for a document and not this. An abstract class and not an interface,
 * because Nest needs something that still exists when the program runs.
 */
export abstract class DocumentStorage {
  /**
   * Returns the key to find the content again. The storage makes it up, so that nothing a
   * person typed can end up in a path.
   */
  abstract save(companyId: string, content: Buffer): Promise<string>;
  /** Fails when there is nothing under this key, before you have sent anything. */
  abstract open(key: string): Promise<Readable>;
  /** Doing it twice is fine. */
  abstract remove(key: string): Promise<void>;
}

const KEY = /^[0-9a-f-]{36}\/[0-9a-f-]{36}$/;

/** Files in a folder, in the place of an object store. One folder for each company. */
@Injectable()
export class LocalDocumentStorage extends DocumentStorage {
  private readonly root: string;

  constructor(@Inject(ENV) env: Env) {
    super();
    this.root = resolve(env.DOCUMENT_DIR);
  }

  async save(companyId: string, content: Buffer): Promise<string> {
    const key = `${companyId}/${randomUUID()}`;
    const path = this.pathOf(key);
    await mkdir(dirname(path), { recursive: true });
    try {
      // wx refuses to write over a file that exists.
      await writeFile(path, content, { flag: 'wx', mode: 0o600 });
    } catch (error) {
      // When the disk is full, the part that did fit is still there, and nobody else knows the
      // key. A file that was there already is not ours.
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') await rm(path, { force: true });
      throw error;
    }
    return key;
  }

  async open(key: string): Promise<Readable> {
    const file = await open(this.pathOf(key));
    return file.createReadStream();
  }

  async remove(key: string): Promise<void> {
    await rm(this.pathOf(key), { force: true });
  }

  /** The keys come from our own table. This is for the day when one does not. */
  private pathOf(key: string): string {
    if (!KEY.test(key)) throw new Error('not a key of a stored document');
    return join(this.root, key);
  }
}
