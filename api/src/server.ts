import { createPool } from './db/pool.js';
import { migrate } from './db/migrate.js';
import { config } from './config.js';
import { ensureJwtSecret } from './db/secret.js';
import { buildApp } from './http/app.js';
import { startWorker, sweep } from './domain/escalation.js';

async function main() {
  const pool = createPool(config.databaseUrl);
  await migrate(pool);
  await ensureJwtSecret(pool);
  if (config.seed) {
    const { seed } = await import('./db/seed.js');
    await seed(pool);
  }

  const app = buildApp(pool, { afterClockChange: () => sweep(pool) });
  const server = app.listen(config.port, () => {
    console.log(`[${config.instanceId}] API listening on :${config.port} (test clock ${config.devClock ? 'ENABLED' : 'disabled'})`);
  });
  // The worker sweeps immediately on boot (catches up anything that fell due while we were down), then every few seconds.
  const worker = startWorker(pool);

  const shutdown = (signal: string) => {
    console.log(`[${config.instanceId}] ${signal}: shutting down`);
    worker.stop();
    server.close(() => void pool.end().then(() => process.exit(0)));
    setTimeout(() => process.exit(0), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((e) => {
  console.error('Failed to start', e);
  process.exit(1);
});
