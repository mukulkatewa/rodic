import multer from 'multer';
import type { NextFunction, Request, Response } from 'express';
import type { PoolClient } from '../db/pool.js';
import { ValidationError } from '../domain/types.js';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_FILES = 5;

const ALLOWED: Record<string, string[]> = {
  'application/pdf': ['.pdf'],
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES, files: MAX_FILES, fields: 30 },
  fileFilter: (_req, file, cb) => {
    const ext = file.originalname.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? '';
    const ok = ALLOWED[file.mimetype]?.includes(ext);
    if (!ok) return cb(new ValidationError('Only PDF, PNG, JPG, DOCX and XLSX files are allowed', { files: `${file.originalname} is not an allowed file type` }));
    cb(null, true);
  },
});

/** Accepts JSON or multipart (fields + `files`). Multer errors become friendly 400s. */
export function acceptFiles(req: Request, res: Response, next: NextFunction) {
  if (!req.is('multipart/form-data')) return next();
  upload.array('files', MAX_FILES)(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof ValidationError) return next(err);
    if (err instanceof multer.MulterError) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Each file must be 10 MB or smaller'
        : err.code === 'LIMIT_FILE_COUNT' ? `At most ${MAX_FILES} files` : err.message;
      return next(new ValidationError(msg, { files: msg }));
    }
    next(err);
  });
}

export function filesOf(req: Request): Express.Multer.File[] {
  return (req.files as Express.Multer.File[] | undefined) ?? [];
}

export async function saveAttachments(
  c: PoolClient,
  files: Express.Multer.File[],
  a: { grievanceId: number; uploadedBy: number; at: Date; visibility: 'PUBLIC' | 'INTERNAL'; messageId?: number | null; internalNoteId?: number | null },
): Promise<void> {
  for (const f of files) {
    await c.query(
      `INSERT INTO attachments(grievance_id, message_id, internal_note_id, visibility, filename, mime, size, content, uploaded_by, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [a.grievanceId, a.messageId ?? null, a.internalNoteId ?? null, a.visibility, f.originalname.slice(0, 200), f.mimetype, f.size, f.buffer, a.uploadedBy, a.at],
    );
  }
}
