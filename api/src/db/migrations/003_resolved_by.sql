-- The officer who resolved the current cycle: a first dispute goes back to them (case study, variant C).
ALTER TABLE grievances ADD COLUMN resolved_by integer REFERENCES users(id);
