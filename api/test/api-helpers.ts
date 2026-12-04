import request from 'supertest';
import type { Express } from 'express';
import { signToken } from '../src/http/auth.js';
import type { User } from '../src/domain/types.js';

export function as(app: Express, u: User) {
  const auth = { Authorization: `Bearer ${signToken(u)}` };
  return {
    get: (p: string) => request(app).get(p).set(auth),
    post: (p: string) => request(app).post(p).set(auth),
    put: (p: string) => request(app).put(p).set(auth),
    patch: (p: string) => request(app).patch(p).set(auth),
    delete: (p: string) => request(app).delete(p).set(auth),
  };
}
