function bool(v: string | undefined, d: boolean): boolean {
  if (v === undefined || v === '') return d;
  return v === 'true' || v === '1';
}

export const config = {
  get databaseUrl() {
    return process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5544/grievance';
  },
  get jwtSecret() {
    const s = process.env.JWT_SECRET;
    if (!s && process.env.NODE_ENV === 'production') throw new Error('JWT_SECRET is required in production');
    return s ?? 'dev-only-secret-change-me';
  },
  /** Test clock is only available when explicitly enabled. */
  get devClock() {
    return bool(process.env.DEV_CLOCK, false);
  },
  get workerIntervalMs() {
    return Number(process.env.WORKER_INTERVAL_MS ?? 5000);
  },
  get uploadDir() {
    return process.env.UPLOAD_DIR ?? './uploads';
  },
  get instanceId() {
    return process.env.INSTANCE_ID ?? 'local';
  },
  get seed() {
    return bool(process.env.SEED, false);
  },
  /** When set, the API also serves the built web app from this folder (single-service hosting). */
  get webDist() {
    return process.env.WEB_DIST || null;
  },
  get port() {
    return Number(process.env.PORT ?? 3000);
  },
};
