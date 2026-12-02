import type { IssueCategory, IssuePriority, IssueStatus } from '@/lib/issue-values';

export type { IssueCategory, IssuePriority, IssueStatus } from '@/lib/issue-values';

/** A report as the staff dashboard shows it. */
export interface IssueReport {
  id: string;
  description: string;
  category: IssueCategory;
  /** 0, 0 means the reporter set no map pin. */
  location: {
    lat: number;
    lng: number;
  };
  address: string;
  /** Address of the photo for signed-in staff, or null when there is none. */
  photoUrl: string | null;
  status: IssueStatus;
  priority: IssuePriority;
  reason: string;
  createdAt: Date;
}
