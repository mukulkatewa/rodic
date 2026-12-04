export const CATEGORIES = [
  'PAYMENT_DELAY', 'RFI_DELAY', 'DRAWING_APPROVAL_DELAY', 'LAND_HINDRANCE', 'UTILITY_SHIFTING', 'EXTENSION_OF_TIME', 'OTHER',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABELS: Record<Category, string> = {
  PAYMENT_DELAY: 'Payment delay',
  RFI_DELAY: 'RFI or inspection delay',
  DRAWING_APPROVAL_DELAY: 'Drawing approval delay',
  LAND_HINDRANCE: 'Land or site hindrance',
  UTILITY_SHIFTING: 'Utility shifting',
  EXTENSION_OF_TIME: 'Extension of time',
  OTHER: 'Other',
};

export const STATUSES = [
  'SUBMITTED', 'ACKNOWLEDGED', 'UNDER_REVIEW', 'AWAITING_CONTRACTOR', 'RESOLVED', 'REOPENED', 'CLOSED',
] as const;
export type Status = (typeof STATUSES)[number];

export type Role = 'CONTRACTOR' | 'OFFICER' | 'ADMIN';
export type SlaMode = 'DAYS' | 'HOURS';
export type Level = 1 | 2 | 3;

export interface User {
  id: number;
  name: string;
  email: string;
  role: Role;
  company_id: number | null;
  designation: string | null;
  officer_level: number | null;
}

export interface Rules {
  variantA: boolean;
  variantAThreshold: number;
  variantB: boolean;
  variantC: boolean;
  variantD: boolean;
}

export interface GrievanceRow {
  id: number;
  number: string;
  company_id: number;
  raised_by: number;
  package_id: number;
  category: Category;
  subject: string;
  description: string;
  amount: number | null;
  reference: string | null;
  status: Status;
  current_level: Level;
  assigned_officer_id: number | null;
  sla_mode: SlaMode;
  rules: Rules;
  submitted_at: Date;
  sla_anchor_at: Date;
  sla_anchor_rule: 'START' | 'EXACT';
  sla_length: number;
  paused_units: number;
  ack_length: number | null;
  ack_due_at: Date | null;
  original_due_at: Date | null;
  current_due_at: Date | null;
  paused_at: Date | null;
  acknowledged_at: Date | null;
  resolved_at: Date | null;
  resolved_level: number | null;
  resolved_by: number | null;
  auto_close_at: Date | null;
  closed_at: Date | null;
  cycle: number;
  reopen_count: number;
  breached: boolean;
  linked_grievance_id: number | null;
  rating: number | null;
  rating_comment: string | null;
  version: number;
}

export class DomainError extends Error {
  constructor(public status: number, public code: string, message: string, public fields?: Record<string, string>) {
    super(message);
  }
}
export class NotFoundError extends DomainError {
  constructor(what = 'Not found') { super(404, 'NOT_FOUND', what); }
}
export class ForbiddenError extends DomainError {
  constructor(msg = 'You are not allowed to do this') { super(403, 'FORBIDDEN', msg); }
}
export class InvalidTransitionError extends DomainError {
  constructor(msg: string) { super(409, 'INVALID_TRANSITION', msg); }
}
export class ValidationError extends DomainError {
  constructor(msg: string, fields?: Record<string, string>) { super(400, 'VALIDATION', msg, fields); }
}
