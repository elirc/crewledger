import { z } from 'zod';
import { daySchema, idSchema, pageQuerySchema } from './common';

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

/**
 * For a document that was filed wrongly. What is left out stays the way it is, except that a
 * document always gets the mark when it becomes a contract.
 */
export const correctDocumentSchema = z
  .strictObject({
    kind: documentKindSchema.optional(),
    /** Taking the mark off shows the document to more people, so it is never done by itself. */
    aboutPay: z.boolean().optional(),
    /**
     * How the document was filed on the page that the person looked at. When that has changed, they
     * get `document_changed`, so that nobody takes off a mark that they never saw.
     */
    before: z.strictObject({ kind: documentKindSchema, aboutPay: z.boolean() }),
  })
  .refine(({ kind, aboutPay }) => kind !== undefined || aboutPay !== undefined, {
    path: ['kind'],
    message: 'Choose what to change',
  });
export type CorrectDocument = z.infer<typeof correctDocumentSchema>;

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
  /** Whether the reader may correct how it was filed, and remove it. */
  canChange: z.boolean(),
});
export type EmployeeDocument = z.infer<typeof employeeDocumentSchema>;

export interface EmployeeDocumentList {
  /** Newest first. A document that the caller may not open is left out. */
  items: EmployeeDocument[];
  canUpload: boolean;
  /** False for someone who may add documents, but none about pay, so no contract either. */
  canUploadAboutPay: boolean;
}

export const checklistKindSchema = z.enum(['onboarding', 'offboarding']);
export type ChecklistKind = z.infer<typeof checklistKindSchema>;

/** Who has to do a task. There is no role for IT, see docs/permissions.md. */
export const checklistAssigneeSchema = z.enum(['employee', 'manager', 'hr', 'it']);
export type ChecklistAssignee = z.infer<typeof checklistAssigneeSchema>;

/** One task in a template. The template is a list of these, in the order they are shown. */
export const checklistTemplateTaskSchema = z.strictObject({
  title: z.string().trim().min(1).max(200),
  assignee: checklistAssigneeSchema,
  /**
   * Days after day 0, or before it when it is negative. For onboarding, day 0 is the first day
   * of work. For offboarding, it is the first day that someone no longer works here, so their
   * last day of work is -1.
   */
  dayOffset: z.number().int().min(-365).max(365),
});
export type ChecklistTemplateTask = z.infer<typeof checklistTemplateTaskSchema>;

export const checklistTaskSchema = z.object({
  id: idSchema,
  title: z.string(),
  assignee: checklistAssigneeSchema,
  dueOn: daySchema,
  completedAt: z.iso.datetime().nullable(),
  completedBy: z.object({ id: idSchema, name: z.string() }).nullable(),
  /** Whether the reader may tick it off, or open it again. */
  canUpdate: z.boolean(),
});
export type ChecklistTaskDetails = z.infer<typeof checklistTaskSchema>;

export const checklistSchema = z.object({
  id: idSchema,
  kind: checklistKindSchema,
  employee: z.object({ id: idSchema, name: z.string() }),
  createdAt: z.iso.datetime(),
  tasks: z.array(checklistTaskSchema),
});
export type ChecklistDetails = z.infer<typeof checklistSchema>;

export interface ChecklistList {
  items: ChecklistDetails[];
}

export const checklistQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
  cursor: idSchema.optional(),
  /** `mine` is about the reader, `people` about everyone else whose checklist they may see. */
  box: z.enum(['mine', 'people']),
});
export type ChecklistQuery = z.infer<typeof checklistQuerySchema>;
