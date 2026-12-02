/**
 * The fixed lists a report's fields are checked against. Kept free of UI
 * imports so the server code and its tests can use them on their own.
 */

export const ISSUE_CATEGORY_VALUES = [
  'pothole',
  'streetlight_out',
  'trash_overflow',
  'graffiti',
  'abandoned_vehicle',
  'fallen_tree',
  'broken_sidewalk',
  'damaged_sign',
  'water_leak',
] as const;

export const ISSUE_STATUSES = ['Submitted', 'Acknowledged', 'In Progress', 'Resolved'] as const;
export const ISSUE_PRIORITIES = ['Low', 'Medium', 'High'] as const;

export type IssueCategory = (typeof ISSUE_CATEGORY_VALUES)[number];
export type IssueStatus = (typeof ISSUE_STATUSES)[number];
export type IssuePriority = (typeof ISSUE_PRIORITIES)[number];

/** What a new report starts with until staff review it. */
export const NEW_ISSUE_STATUS: IssueStatus = 'Submitted';
export const NEW_ISSUE_PRIORITY: IssuePriority = 'Medium';
export const NEW_ISSUE_NOTE = 'Awaiting review';

/** Field sizes, enforced on the server for every report and every staff edit. */
export const MAX_DESCRIPTION_LENGTH = 2000;
export const MAX_ADDRESS_LENGTH = 300;
export const MAX_NOTE_LENGTH = 240;
