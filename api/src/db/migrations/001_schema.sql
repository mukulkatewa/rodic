-- Contractor grievance redressal: core schema.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE companies (
  id          serial PRIMARY KEY,
  name        text NOT NULL UNIQUE,
  type        text NOT NULL CHECK (type IN ('CONTRACTOR', 'CLIENT')),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id             serial PRIMARY KEY,
  name           text NOT NULL,
  email          text NOT NULL UNIQUE,
  password_hash  text NOT NULL,
  role           text NOT NULL CHECK (role IN ('CONTRACTOR', 'OFFICER', 'ADMIN')),
  company_id     int REFERENCES companies(id),
  designation    text,
  officer_level  smallint CHECK (officer_level IN (1, 2, 3)),
  active         boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (role <> 'CONTRACTOR' OR company_id IS NOT NULL)
);

CREATE TABLE packages (
  id                     serial PRIMARY KEY,
  code                   text NOT NULL UNIQUE,
  name                   text NOT NULL,
  contractor_company_id  int NOT NULL REFERENCES companies(id),
  chainage_from          text,
  chainage_to            text,
  created_at             timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE routing_rules (
  id          serial PRIMARY KEY,
  package_id  int NOT NULL REFERENCES packages(id),
  category    text NOT NULL,
  level       smallint NOT NULL CHECK (level IN (1, 2, 3)),
  officer_id  int NOT NULL REFERENCES users(id),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (package_id, category, level)
);

CREATE TABLE holidays (
  date  date PRIMARY KEY,
  name  text NOT NULL
);

CREATE TABLE officer_leave (
  id                    serial PRIMARY KEY,
  officer_id            int NOT NULL REFERENCES users(id),
  from_date             date NOT NULL,
  to_date               date NOT NULL,
  alternate_officer_id  int NOT NULL REFERENCES users(id),
  reason                text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (to_date >= from_date),
  CHECK (alternate_officer_id <> officer_id)
);

CREATE TABLE settings (
  key    text PRIMARY KEY,
  value  jsonb NOT NULL
);

CREATE SEQUENCE grievance_number_seq;

CREATE TABLE grievances (
  id                   serial PRIMARY KEY,
  number               text NOT NULL UNIQUE,
  company_id           int NOT NULL REFERENCES companies(id),
  raised_by            int NOT NULL REFERENCES users(id),
  package_id           int NOT NULL REFERENCES packages(id),
  category             text NOT NULL CHECK (category IN ('PAYMENT_DELAY', 'RFI_DELAY', 'DRAWING_APPROVAL_DELAY', 'LAND_HINDRANCE', 'UTILITY_SHIFTING', 'EXTENSION_OF_TIME', 'OTHER')),
  subject              text NOT NULL,
  description          text NOT NULL,
  amount               numeric(16, 2) CHECK (amount IS NULL OR amount >= 0),
  reference            text,
  status               text NOT NULL CHECK (status IN ('SUBMITTED', 'ACKNOWLEDGED', 'UNDER_REVIEW', 'AWAITING_CONTRACTOR', 'RESOLVED', 'REOPENED', 'CLOSED')),
  current_level        smallint NOT NULL CHECK (current_level IN (1, 2, 3)),
  assigned_officer_id  int REFERENCES users(id),
  sla_mode             text NOT NULL CHECK (sla_mode IN ('DAYS', 'HOURS')),
  rules                jsonb NOT NULL,            -- snapshot of variant settings at creation
  submitted_at         timestamptz NOT NULL,      -- test-clock time
  -- Deadline inputs for the current level (deadlines below are derived from these).
  sla_anchor_at        timestamptz NOT NULL,
  sla_anchor_rule      text NOT NULL CHECK (sla_anchor_rule IN ('START', 'EXACT')),
  sla_length           int NOT NULL,              -- working days (DAYS) or working minutes (HOURS)
  paused_units         int NOT NULL DEFAULT 0,
  ack_length           int,
  -- Derived (cached) deadlines.
  ack_due_at           timestamptz,
  original_due_at      timestamptz,
  current_due_at       timestamptz,
  paused_at            timestamptz,
  acknowledged_at      timestamptz,
  resolved_at          timestamptz,
  resolved_level       smallint,
  auto_close_at        timestamptz,
  closed_at            timestamptz,
  cycle                int NOT NULL DEFAULT 1,
  reopen_count         int NOT NULL DEFAULT 0,
  breached             boolean NOT NULL DEFAULT false,
  linked_grievance_id  int REFERENCES grievances(id),
  rating               smallint CHECK (rating BETWEEN 1 AND 5),
  rating_comment       text,
  version              int NOT NULL DEFAULT 1,
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX grievances_due_idx ON grievances (status, current_due_at) WHERE NOT breached;
CREATE INDEX grievances_company_idx ON grievances (company_id);
CREATE INDEX grievances_subject_trgm ON grievances USING gin (subject gin_trgm_ops);

-- Routing snapshot taken at creation: admin edits never change these rows.
CREATE TABLE grievance_routing (
  grievance_id  int NOT NULL REFERENCES grievances(id) ON DELETE CASCADE,
  level         smallint NOT NULL CHECK (level IN (1, 2, 3)),
  officer_id    int NOT NULL REFERENCES users(id),
  PRIMARY KEY (grievance_id, level)
);

-- Who actually held the grievance at each level (variant D: intended vs actual).
CREATE TABLE assignments (
  id                   serial PRIMARY KEY,
  grievance_id         int NOT NULL REFERENCES grievances(id) ON DELETE CASCADE,
  cycle                int NOT NULL,
  level                smallint NOT NULL,
  intended_officer_id  int NOT NULL REFERENCES users(id),
  actual_officer_id    int NOT NULL REFERENCES users(id),
  reason               text NOT NULL CHECK (reason IN ('CREATED', 'ESCALATED', 'REOPENED', 'SECOND_DISPUTE')),
  at                   timestamptz NOT NULL
);
CREATE INDEX assignments_grievance_idx ON assignments (grievance_id);
CREATE INDEX assignments_officer_idx ON assignments (actual_officer_id);

-- One row per escalation step. The UNIQUE key makes a duplicate impossible.
CREATE TABLE escalations (
  id             serial PRIMARY KEY,
  grievance_id   int NOT NULL REFERENCES grievances(id) ON DELETE CASCADE,
  cycle          int NOT NULL,
  from_level     smallint NOT NULL,
  to_level       smallint,                 -- NULL = marked BREACHED after level 3
  officer_id     int REFERENCES users(id), -- officer who missed the deadline
  due_at_missed  timestamptz NOT NULL,
  effective_at   timestamptz NOT NULL,
  processed_at   timestamptz NOT NULL,
  instance_id    text,
  UNIQUE (grievance_id, cycle, from_level)
);

-- Visible to the contractor.
CREATE TABLE messages (
  id            serial PRIMARY KEY,
  grievance_id  int NOT NULL REFERENCES grievances(id) ON DELETE CASCADE,
  author_id     int NOT NULL REFERENCES users(id),
  kind          text NOT NULL CHECK (kind IN ('SUBMISSION', 'ACKNOWLEDGEMENT', 'INFO_REQUEST', 'CONTRACTOR_REPLY', 'RESOLUTION', 'DISPUTE', 'ACCEPTANCE', 'UPDATE')),
  body          text NOT NULL,
  created_at    timestamptz NOT NULL
);

-- Officers only. Separate table so contractor queries can never pick it up by accident.
CREATE TABLE internal_notes (
  id            serial PRIMARY KEY,
  grievance_id  int NOT NULL REFERENCES grievances(id) ON DELETE CASCADE,
  author_id     int NOT NULL REFERENCES users(id),
  body          text NOT NULL,
  created_at    timestamptz NOT NULL
);

CREATE TABLE attachments (
  id                int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  grievance_id      int NOT NULL REFERENCES grievances(id) ON DELETE CASCADE,
  message_id        int REFERENCES messages(id),
  internal_note_id  int REFERENCES internal_notes(id),
  visibility        text NOT NULL CHECK (visibility IN ('PUBLIC', 'INTERNAL')),
  filename          text NOT NULL,
  storage_key       text NOT NULL,
  mime              text NOT NULL,
  size              int NOT NULL,
  uploaded_by       int NOT NULL REFERENCES users(id),
  created_at        timestamptz NOT NULL,
  CHECK (internal_note_id IS NULL OR visibility = 'INTERNAL')
);

-- Outbox: every status change / escalation writes here in the same transaction.
CREATE TABLE notifications (
  id            serial PRIMARY KEY,
  user_id       int NOT NULL REFERENCES users(id),
  channel       text NOT NULL CHECK (channel IN ('EMAIL', 'IN_APP')),
  grievance_id  int REFERENCES grievances(id) ON DELETE CASCADE,
  subject       text NOT NULL,
  body          text NOT NULL,
  created_at    timestamptz NOT NULL,
  read_at       timestamptz,
  sent_at       timestamptz
);
CREATE INDEX notifications_user_idx ON notifications (user_id, channel, created_at DESC);

CREATE TABLE audit_log (
  id         bigserial PRIMARY KEY,
  actor_id   int REFERENCES users(id),   -- NULL = system (escalation worker)
  entity     text NOT NULL,
  entity_id  int NOT NULL,
  action     text NOT NULL,
  field      text,
  old_value  text,
  new_value  text,
  at_clock   timestamptz NOT NULL,       -- app (test-clock) time
  at_real    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_entity_idx ON audit_log (entity, entity_id);
