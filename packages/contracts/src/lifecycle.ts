import { z } from 'zod';
import { idSchema } from './common';

export const documentKindSchema = z.enum(['id_check', 'contract', 'certificate', 'other']);
export type DocumentKind = z.infer<typeof documentKindSchema>;

/** What a file has to be, going by its content. Its name does not matter. */
export const documentMediaTypeSchema = z.enum(['application/pdf', 'image/png', 'image/jpeg']);
export type DocumentMediaType = z.infer<typeof documentMediaTypeSchema>;

/** 10 MB. The web server in docker/nginx.conf has to let a bit more than this through. */
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

/**
 * The fields that go with an upload. It is a multipart form, because of the file, which has
 * the name `file`. Everything in a form is text, also true and false.
 */
export const uploadDocumentSchema = z
  .strictObject({
    kind: documentKindSchema,
    /**
     * Whether the document says something about pay. Then you need `compensation.read` for that
     * person as well, to upload it and to open it. A contract always counts as if it does, so
     * only there it can be left out.
     */
    aboutPay: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .optional(),
  })
  // Without a default. Someone who forgets the field would show a pay letter to more people.
  .refine(({ kind, aboutPay }) => kind === 'contract' || aboutPay !== undefined, {
    path: ['aboutPay'],
    message: 'Say whether the document is about pay',
  });
export type UploadDocument = z.infer<typeof uploadDocumentSchema>;

export const employeeDocumentSchema = z.object({
  id: idSchema,
  employeeId: idSchema,
  kind: documentKindSchema,
  aboutPay: z.boolean(),
  /** The name it is downloaded with. Its ending always fits the content. */
  fileName: z.string(),
  mediaType: documentMediaTypeSchema,
  sizeBytes: z.number().int(),
  uploadedAt: z.iso.datetime(),
  uploadedBy: z.object({ id: idSchema, name: z.string() }),
});
export type EmployeeDocument = z.infer<typeof employeeDocumentSchema>;

export interface EmployeeDocumentList {
  /** Newest first. A document that the caller may not open is left out. */
  items: EmployeeDocument[];
  canUpload: boolean;
  /** False for someone who may add documents, but none about pay, so no contract either. */
  canUploadAboutPay: boolean;
}
