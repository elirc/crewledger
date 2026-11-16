import { z } from 'zod';
import { idSchema, pageQuerySchema, type Page } from './common';

/** What we tell people about. Who is told is in docs/permissions.md. */
export const notificationKindSchema = z.enum([
  'approval_requested',
  'approval_completed',
  'employee_hired',
  'payroll_run_finalised',
  'role_granted',
  'bank_account_changed',
]);
export type NotificationKind = z.infer<typeof notificationKindSchema>;

export const notificationSchema = z.object({
  id: idSchema,
  kind: notificationKindSchema,
  title: z.string(),
  /** A page in the web app. Null when there is nothing to open. */
  link: z.string().nullable(),
  createdAt: z.iso.datetime(),
  /** Null until the person has read it. */
  readAt: z.iso.datetime().nullable(),
});
export type NotificationDetails = z.infer<typeof notificationSchema>;

export const notificationQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
  cursor: idSchema.optional(),
});
export type NotificationQuery = z.infer<typeof notificationQuerySchema>;

/** Newest first. */
export interface NotificationPage extends Page<NotificationDetails> {
  /** All of them, not only the ones on this page. */
  unread: number;
}

export const readNotificationsSchema = z.strictObject({
  /**
   * The newest one that the person could see. What came in after that stays unread, because they
   * do not know about it yet.
   */
  upTo: idSchema,
});
export type ReadNotifications = z.infer<typeof readNotificationsSchema>;

export const saveNotificationPreferenceSchema = z.strictObject({
  inApp: z.boolean(),
  byEmail: z.boolean(),
});
export type SaveNotificationPreference = z.infer<typeof saveNotificationPreferenceSchema>;

export const notificationPreferenceSchema = z.object({
  kind: notificationKindSchema,
  inApp: z.boolean(),
  byEmail: z.boolean(),
  /** Nobody can turn this kind off in the app. */
  alwaysInApp: z.boolean(),
  /** Nor by email. */
  alwaysByEmail: z.boolean(),
});
export type NotificationPreferenceDetails = z.infer<typeof notificationPreferenceSchema>;

export interface NotificationPreferenceList {
  items: NotificationPreferenceDetails[];
}
