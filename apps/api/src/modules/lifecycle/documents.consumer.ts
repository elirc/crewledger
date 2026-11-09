import { EventConsumer, OnEvent, type DomainEvent } from '../../platform/events';
import { DocumentStorage } from './document-storage';

/** Deletes the file of a document that was removed. Trying again is fine, also when it is gone. */
@EventConsumer('lifecycle')
export class DocumentsConsumer {
  constructor(private readonly storage: DocumentStorage) {}

  @OnEvent('document.removed')
  async removed({ payload }: DomainEvent<'document.removed'>): Promise<void> {
    await this.storage.remove(payload.storageKey);
  }
}
