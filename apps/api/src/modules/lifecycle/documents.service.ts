import type { Readable } from 'node:stream';
import { Injectable, Logger } from '@nestjs/common';
import type {
  CorrectDocument,
  DocumentMediaType,
  EmployeeDocument,
  EmployeeDocumentList,
  UploadDocument,
} from '@crewledger/contracts';
import type { Document } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { DirectoryService } from '../../platform/directory.service';
import { Outbox } from '../../platform/events';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { AuditService } from '../audit';
import { downloadName, mediaTypeOf } from './document-file';
import { DocumentStorage } from './document-storage';

/** A file as the sender gave it to us. The name is not to be trusted. */
export interface UploadedDocument {
  givenName: string;
  content: Buffer;
}

export interface OpenDocument {
  fileName: string;
  mediaType: DocumentMediaType;
  sizeBytes: number;
  content: Readable;
}

/** The documents of one employee, such as a contract or a copy of an ID card. */
@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly directory: DirectoryService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly storage: DocumentStorage,
  ) {}

  /** Leaves out the ones about pay for someone who may not open them. */
  async list(actor: UserActor, employeeId: string): Promise<EmployeeDocumentList> {
    await this.access.assert(actor, 'document.read', employeeId);
    const { companyId } = actor;
    const seesPay = await this.maySeePay(actor, employeeId);
    const canUpload = await this.access.can(actor, 'document.upload', employeeId);
    const rows = await this.prisma.client.document.findMany({
      where: { companyId, employeeId, ...(!seesPay && { aboutPay: false }) },
      orderBy: { id: 'desc' },
    });
    return {
      items: await this.describe(actor, rows, canUpload),
      canUpload,
      canUploadAboutPay: canUpload && seesPay,
    };
  }

  /**
   * The file is stored first and the row second. If we stop in between, there is a file that
   * nobody can reach. The other way round, there would be a document that cannot be opened.
   */
  async upload(
    actor: UserActor,
    employeeId: string,
    input: UploadDocument,
    file: UploadedDocument,
  ): Promise<EmployeeDocument> {
    const { companyId } = actor;
    const { kind } = input;
    const aboutPay = kind === 'contract' || input.aboutPay !== false;
    await this.assertMay(actor, 'document.upload', { employeeId, aboutPay });
    const mediaType = mediaTypeOf(file.content);
    if (!mediaType) {
      const message = 'Choose a PDF, a PNG or a JPEG file';
      throw AppError.invalid('unsupported_file', message, [{ path: 'file', message }]);
    }

    const storageKey = await this.storage.save(companyId, file.content);
    try {
      const row = await this.prisma.transaction(async (tx) => {
        const created = await tx.document.create({
          data: {
            companyId,
            employeeId,
            kind,
            aboutPay,
            fileName: downloadName(file.givenName, mediaType),
            mediaType,
            sizeBytes: file.content.length,
            storageKey,
            uploadedBy: actor.userId,
          },
        });
        // Without the name of the file. People write anything in there, also an amount.
        const target = { type: 'document', id: created.id, companyId };
        const details = { employeeId: created.employeeId, kind, aboutPay };
        await this.audit.record(tx, actor, 'document.uploaded', target, details);
        return created;
      });
      const [document] = await this.describe(actor, [row], true);
      return document!;
    } catch (error) {
      await this.discard(companyId, storageKey);
      throw error;
    }
  }

  /**
   * Some documents show what the rest of the product hides from the same reader: pay, or a whole
   * ID number. So it is recorded when someone else opens one of those, and before they get it.
   */
  async open(actor: UserActor, id: string): Promise<OpenDocument> {
    const row = await this.known(actor, id);
    await this.assertMay(actor, 'document.read', row);
    const { companyId, employeeId, kind, aboutPay } = row;
    if ((aboutPay || kind === 'id_check') && employeeId !== actor.employeeId) {
      await this.prisma.transaction((tx) => {
        const target = { type: 'document', id: row.id, companyId };
        const details = { employeeId, kind, aboutPay };
        return this.audit.record(tx, actor, 'document.opened', target, details);
      });
    }
    return {
      fileName: row.fileName,
      mediaType: row.mediaType as DocumentMediaType,
      sizeBytes: row.sizeBytes,
      content: await this.contentOf(row),
    };
  }

  /**
   * Changes the kind and the mark of a document that was filed wrongly. Putting the mark on shows
   * it to fewer people, so whoever may change the document can do that. Taking it off shows it to
   * more, and needs `compensation.read`. `changeable` asks for that already, because nobody gets
   * to a document with the mark without it.
   */
  async correct(actor: UserActor, id: string, input: CorrectDocument): Promise<void> {
    const row = await this.changeable(actor, id);
    const { companyId, employeeId } = row;
    const { before } = input;
    if (before.kind !== row.kind || before.aboutPay !== row.aboutPay) throw changedMeanwhile();
    const kind = input.kind ?? row.kind;
    if (kind === 'contract' && input.aboutPay === false) {
      const message = 'A contract is always about pay. Choose another kind if it is not one';
      throw AppError.invalid('contract_is_about_pay', message, [{ path: 'aboutPay', message }]);
    }
    const aboutPay = kind === 'contract' || (input.aboutPay ?? row.aboutPay);
    if (kind === row.kind && aboutPay === row.aboutPay) return;

    await this.prisma.transaction(async (tx) => {
      const { count } = await tx.document.updateMany({
        where: sameAs(row),
        data: { kind, aboutPay },
      });
      if (count === 0) throw changedMeanwhile();
      const target = { type: 'document', id: row.id, companyId };
      const details = { employeeId, kind, aboutPay, before };
      await this.audit.record(tx, actor, 'document.corrected', target, details);
    });
  }

  /**
   * For a document that should not be here, such as one of someone else. The file cannot be
   * deleted in the transaction, because it would not come back when that fails. Afterwards, we
   * could stop in between, and then a copy of an ID card would stay that nobody knows about. So
   * the outbox makes sure that it happens, see DocumentsConsumer.
   */
  async remove(actor: UserActor, id: string): Promise<void> {
    const row = await this.changeable(actor, id);
    const { companyId, employeeId, kind, aboutPay, storageKey } = row;
    await this.prisma.transaction(async (tx) => {
      const { count } = await tx.document.deleteMany({ where: sameAs(row) });
      if (count === 0) throw changedMeanwhile();
      const target = { type: 'document', id: row.id, companyId };
      await this.audit.record(tx, actor, 'document.removed', target, {
        employeeId,
        kind,
        aboutPay,
      });
      await this.outbox.publish(tx, companyId, 'document.removed', { storageKey });
    });
  }

  private async known({ companyId }: UserActor, id: string): Promise<Document> {
    const row = await this.prisma.client.document.findFirst({ where: { companyId, id } });
    if (!row) throw AppError.notFound('The document');
    return row;
  }

  /**
   * Someone can remove the document after we have looked it up. Then it is not there any more, and
   * that is all. But a file that is missing while its row is still there is lost, and that has to
   * stay an error.
   */
  private async contentOf({ companyId, id, storageKey }: Document): Promise<Readable> {
    try {
      return await this.storage.open(storageKey);
    } catch (error) {
      const rows = await this.prisma.client.document.count({ where: { companyId, id } });
      throw rows === 0 ? AppError.notFound('The document') : error;
    }
  }

  /** The document, if the actor may correct and remove it. */
  private async changeable(actor: UserActor, id: string): Promise<Document> {
    const row = await this.known(actor, id);
    await this.assertMay(actor, 'document.upload', row);
    if (filedByOthersFor(actor, row)) {
      throw new AppError(
        403,
        'own_document',
        'Someone else added this to your documents. Ask HR to correct it',
      );
    }
    return row;
  }

  /** A document about pay needs a second permission. See docs/permissions.md. */
  private async assertMay(
    actor: UserActor,
    permission: 'document.read' | 'document.upload',
    { employeeId, aboutPay }: Pick<Document, 'employeeId' | 'aboutPay'>,
  ): Promise<void> {
    await this.access.assert(actor, permission, employeeId);
    if (aboutPay && !(await this.maySeePay(actor, employeeId))) throw AppError.forbidden();
  }

  /**
   * People keep their own documents after they left, also a contract. They do not have
   * `compensation.read` any more by then, but they can still open their payslips.
   */
  private async maySeePay(actor: UserActor, employeeId: string): Promise<boolean> {
    if (employeeId === actor.employeeId) return true;
    return this.access.can(actor, 'compensation.read', employeeId);
  }

  /**
   * Removes a file whose row was not written. An error does not always mean that: when the
   * connection breaks during the commit, the row can be there. So this looks first, and when
   * it cannot find out, the file stays.
   */
  private async discard(companyId: string, storageKey: string): Promise<void> {
    try {
      const rows = await this.prisma.client.document.count({ where: { companyId, storageKey } });
      if (rows === 0) await this.storage.remove(storageKey);
    } catch (error) {
      this.logger.error({ storageKey, err: error }, 'could not remove the file of a failed upload');
    }
  }

  /** Only for documents that the actor may see. `mayUpload` is about the employee they belong to. */
  private async describe(
    actor: UserActor,
    rows: Document[],
    mayUpload: boolean,
  ): Promise<EmployeeDocument[]> {
    const { companyId } = actor;
    const uploaderIds = rows.map((row) => row.uploadedBy);
    const accounts = await this.directory.accounts(this.prisma.client, companyId, uploaderIds);
    return rows.map((row) => ({
      id: row.id,
      employeeId: row.employeeId,
      kind: row.kind,
      aboutPay: row.aboutPay,
      fileName: row.fileName,
      mediaType: row.mediaType as DocumentMediaType,
      sizeBytes: row.sizeBytes,
      uploadedAt: row.createdAt.toISOString(),
      uploadedBy: { id: row.uploadedBy, name: accounts.get(row.uploadedBy)!.name },
      canChange: mayUpload && !filedByOthersFor(actor, row),
    }));
  }
}

/**
 * Everyone may add documents to their own file, and correct those. What someone else put there,
 * such as a contract or a warning, is not theirs to remove, also not when they are a company admin.
 */
const filedByOthersFor = (actor: UserActor, { employeeId, uploadedBy }: Document) =>
  employeeId === actor.employeeId && uploadedBy !== actor.userId;

/**
 * The document as long as it is still filed the way it was when we checked who may change it.
 * Otherwise someone could take off a mark that was put on a moment ago.
 */
const sameAs = ({ companyId, id, kind, aboutPay }: Document) => ({ companyId, id, kind, aboutPay });

const changedMeanwhile = () =>
  AppError.conflict(
    'document_changed',
    'Someone else has just changed or removed this document. Reload and try again',
  );
