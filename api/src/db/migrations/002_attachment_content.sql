-- Store attachment bytes in the database: every API copy (and any host) sees the same files,
-- and a file is saved in the same transaction as the message/note it belongs to.
ALTER TABLE attachments ADD COLUMN content bytea NOT NULL;
ALTER TABLE attachments DROP COLUMN storage_key;
