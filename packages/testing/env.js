// Runs in every integration test file, before anything reads the environment.
const { join } = require('node:path');
const { databaseUrl, documentsDir, prefix } = require('./names');

const worker = process.env.JEST_WORKER_ID ?? '1';
Object.assign(process.env, {
  NODE_ENV: 'test',
  LOG_LEVEL: process.env.LOG_LEVEL ?? 'silent',
  DATABASE_URL: databaseUrl(worker),
  REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6391',
  QUEUE_PREFIX: `${prefix}_${worker}`,
  DOCUMENT_DIR: join(documentsDir, worker),
  SSO_MOCK: 'on',
  ACCOUNTING_WEBHOOK_SECRET: 'test-webhook-secret',
});
