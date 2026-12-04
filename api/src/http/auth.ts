import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import type { Pool } from '../db/pool.js';
import { config } from '../config.js';
import { DomainError, ForbiddenError, type Role, type User } from '../domain/types.js';
import { parseOrThrow } from '../domain/grievances.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request { user?: User }
  }
}

class UnauthorizedError extends DomainError {
  constructor(msg = 'Please sign in') { super(401, 'UNAUTHORIZED', msg); }
}

const USER_COLS = 'id, name, email, role, company_id, designation, officer_level';

export function signToken(u: Pick<User, 'id' | 'role' | 'company_id'>): string {
  return jwt.sign({ sub: String(u.id), role: u.role, companyId: u.company_id }, config.jwtSecret, { expiresIn: '8h' });
}

/** Verifies the token, then reloads the user so a deactivated user or changed role takes effect at once. */
export function requireAuth(pool: Pool) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const h = req.headers.authorization;
    const token = h?.startsWith('Bearer ') ? h.slice(7) : undefined;
    if (!token) return next(new UnauthorizedError());
    let sub: string;
    try {
      sub = String((jwt.verify(token, config.jwtSecret) as jwt.JwtPayload).sub);
    } catch {
      return next(new UnauthorizedError('Your session has expired. Please sign in again.'));
    }
    const r = await pool.query(`SELECT ${USER_COLS} FROM users WHERE id = $1 AND active`, [Number(sub)]);
    if (!r.rows[0]) return next(new UnauthorizedError());
    req.user = r.rows[0];
    next();
  };
}

export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) return next(new ForbiddenError());
    next();
  };
}

// Tiny in-memory login throttle (per IP). Good enough to slow down password guessing.
const attempts = new Map<string, { n: number; until: number }>();
function throttle(ip: string): void {
  const now = Date.now();
  const a = attempts.get(ip);
  if (!a || a.until < now) attempts.set(ip, { n: 1, until: now + 60_000 });
  else if (++a.n > 10) throw new DomainError(429, 'TOO_MANY_ATTEMPTS', 'Too many sign-in attempts. Try again in a minute.');
}

const loginSchema = z.object({ email: z.string().trim().toLowerCase().min(1), password: z.string().min(1) });

export function loginHandler(pool: Pool) {
  return async (req: Request, res: Response) => {
    throttle(req.ip ?? 'unknown');
    const { email, password } = parseOrThrow(loginSchema, req.body);
    const r = await pool.query(`SELECT ${USER_COLS}, password_hash FROM users WHERE lower(email) = $1 AND active`, [email]);
    const row = r.rows[0];
    // Same message whether the email or the password was wrong.
    if (!row || !(await bcrypt.compare(password, row.password_hash))) throw new UnauthorizedError('Email or password is incorrect');
    const { password_hash: _drop, ...user } = row;
    res.json({ token: signToken(user), user: await publicUser(pool, user) });
  };
}

export async function publicUser(pool: Pool, u: User) {
  const company = u.company_id ? (await pool.query(`SELECT name, type FROM companies WHERE id=$1`, [u.company_id])).rows[0] : null;
  return {
    id: u.id, name: u.name, email: u.email, role: u.role, designation: u.designation, officerLevel: u.officer_level,
    company: company ? { id: u.company_id, name: company.name, type: company.type } : null,
  };
}
