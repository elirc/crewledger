import type { ChecklistKind, ChecklistTemplateTask } from '@crewledger/contracts';

/**
 * What a company starts with, until it has a template of its own.
 *
 * There are no tasks for the manager before someone's first day, because the reporting line
 * starts on that day, and none when someone leaves, because managers do not see that checklist.
 * See docs/permissions.md.
 */
export const builtInTemplates: Record<ChecklistKind, ChecklistTemplateTask[]> = {
  // Day 0 is the first day of work.
  onboarding: [
    { title: 'File the signed contract', assignee: 'hr', dayOffset: -7 },
    { title: 'Create a work account and an email address', assignee: 'it', dayOffset: -5 },
    { title: 'Create a laptop login', assignee: 'it', dayOffset: -3 },
    { title: 'Look at the ID and keep a copy', assignee: 'hr', dayOffset: 0 },
    { title: 'Introduce them to the team', assignee: 'manager', dayOffset: 0 },
    { title: 'Read the safety rules', assignee: 'employee', dayOffset: 1 },
    { title: 'Check your contact details', assignee: 'employee', dayOffset: 3 },
    { title: 'Talk about how the first month went', assignee: 'manager', dayOffset: 30 },
  ],
  // Day 0 is the first day they no longer work here, so the last day of work is -1.
  offboarding: [
    { title: 'Confirm the last day in writing', assignee: 'hr', dayOffset: -14 },
    {
      title: 'Tell their manager, and agree on who takes over open work',
      assignee: 'hr',
      dayOffset: -10,
    },
    { title: 'Check your address for the last papers', assignee: 'employee', dayOffset: -3 },
    { title: 'Hand in the laptop, the keys and the badge', assignee: 'employee', dayOffset: -1 },
    {
      title: 'Check that the laptop, the keys and the badge are back',
      assignee: 'hr',
      dayOffset: 0,
    },
    { title: 'Close the laptop login and the email address', assignee: 'it', dayOffset: 0 },
    { title: 'Send the certificate of employment', assignee: 'hr', dayOffset: 14 },
  ],
};
