export type Role = 'CONTRACTOR' | 'OFFICER' | 'ADMIN';
export type Status = 'SUBMITTED' | 'ACKNOWLEDGED' | 'UNDER_REVIEW' | 'AWAITING_CONTRACTOR' | 'RESOLVED' | 'REOPENED' | 'CLOSED';

export interface Me {
  id: number; name: string; email: string; role: Role; designation: string | null; officerLevel: number | null;
  company: { id: number; name: string; type: string } | null;
}

export const CATEGORIES: { value: string; label: string }[] = [
  { value: 'PAYMENT_DELAY', label: 'Payment delay' },
  { value: 'RFI_DELAY', label: 'RFI or inspection delay' },
  { value: 'DRAWING_APPROVAL_DELAY', label: 'Drawing approval delay' },
  { value: 'LAND_HINDRANCE', label: 'Land or site hindrance' },
  { value: 'UTILITY_SHIFTING', label: 'Utility shifting' },
  { value: 'EXTENSION_OF_TIME', label: 'Extension of time' },
  { value: 'OTHER', label: 'Other' },
];
export const categoryLabel = (v: string) => CATEGORIES.find((c) => c.value === v)?.label ?? v;

export interface Attachment { id: number; filename: string; mime: string; size: number; visibility?: string }
export interface Message { id: number; kind: string; body: string; createdAt: string; author: { name: string; role: Role }; attachments: Attachment[] }
export interface HistoryRow { at: string; action: string; field: string | null; old: string | null; new: string | null; actor: string }
export type DueStep = { day: string; counted: true; n: number } | { day: string; counted: false; reason: string; holidayName?: string };

export interface GrievanceListItem {
  id: number; number: string; subject: string; category: string; categoryLabel: string; status: Status; currentLevel: number;
  breached: boolean; amount: number | null; package: { code: string; name: string }; company: { name: string };
  assignedOfficer: { name: string } | null; submittedAt: string; currentDueAt: string | null; ackDueAt: string | null;
  pausedAt: string | null; slaMode: 'DAYS' | 'HOURS';
}

export interface Grievance extends Omit<GrievanceListItem, 'package' | 'assignedOfficer'> {
  package: { id: number; code: string; name: string; chainageFrom: string | null; chainageTo: string | null };
  raisedBy: { name: string; email?: string };
  description: string; reference: string | null; rules: Record<string, unknown>;
  assignedOfficer: { id: number; name: string; designation: string | null } | null;
  levels: { level: number; name: string; designation: string | null }[];
  acknowledgedAt: string | null; originalDueAt: string | null; pausedUnits: number;
  resolvedAt: string | null; autoCloseAt: string | null; closedAt: string | null; cycle: number; reopenCount: number;
  rating: number | null; ratingComment: string | null;
  linkedGrievance: { id: number; number: string; subject: string; status: Status } | null;
  deadline: { mode: 'DAYS' | 'HOURS'; dayZero: string | null; length: number; paused: number; anchorRule: 'START' | 'EXACT'; steps: DueStep[]; left: { current: number | null; ack: number | null; unit: 'days' | 'minutes' } };
  messages: Message[]; attachments: Attachment[]; history: HistoryRow[]; allowedActions: string[];
  internalNotes?: { id: number; body: string; createdAt: string; author: string; attachments: Attachment[] }[];
  escalations?: { cycle: number; fromLevel: number; toLevel: number | null; officer: string | null; dueAtMissed: string; effectiveAt: string; processedAt: string; instanceId: string | null }[];
  assignments?: { cycle: number; level: number; intended: string; actual: string; onLeaveHandover: boolean; reason: string; at: string }[];
}
