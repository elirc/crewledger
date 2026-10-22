import type { Readable } from 'node:stream';
import { Injectable, Logger } from '@nestjs/common';
import type {
  DocumentMediaType,
  EmployeeDocument,
  EmployeeDocumentList,
  UploadDocument,
} from '@crewledger/contracts';
import type { Document } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { DirectoryService } from '../../platform/directory.service';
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
      items: await this.describe(companyId, rows),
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
      const [document] = await this.describe(companyId, [row]);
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
    const row = await this.prisma.client.document.findFirst({
      where: { companyId: actor.companyId, id },
    });
    if (!row) throw AppError.notFound('The document');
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
      content: await this.storage.open(row.storageKey),
    };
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

  private async describe(companyId: string, rows: Document[]): Promise<EmployeeDocument[]> {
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
    }));
  }
}
