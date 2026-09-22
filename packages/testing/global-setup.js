// Builds one migrated template database per checkout. Each Jest worker then gets a
// copy of it, so suites can run at the same time without sharing rows.
const { execFileSync } = require('node:child_process');
const { join } = require('node:path');
const { Client } = require('pg');
const { adminUrl, databaseUrl, prefix } = require('./names');

module.exports = async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    const { rows } = await admin.query('SELECT datname FROM pg_database WHERE datname LIKE $1', [
      `${prefix}%`,
    ]);
    for (const { datname } of rows) await admin.query(`DROP DATABASE "${datname}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${prefix}_template"`);
  } finally {
    await admin.end();
  }
  const db = join(__dirname, '../db');
  const prisma = require.resolve('prisma/build/index.js', { paths: [db] });
  execFileSync(process.execPath, [prisma, 'migrate', 'deploy'], {
    cwd: db,
    env: { ...process.env, DATABASE_URL: databaseUrl('template') },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
};
