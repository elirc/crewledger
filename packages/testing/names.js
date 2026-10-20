const { createHash } = require('node:crypto');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

const adminUrl =
  process.env.TEST_DATABASE_ADMIN_URL ??
  'postgresql://crewledger:crewledger@127.0.0.1:5461/postgres';

// Two checkouts on one machine must not drop each other's test databases.
const checkout = createHash('sha256').update(resolve(__dirname, '../..')).digest('hex').slice(0, 8);
const prefix = `cl_test_${checkout}`;

/** Uploaded files of all workers. Removed after the run, like the databases. */
const documentsDir = join(tmpdir(), `${prefix}_documents`);

function databaseUrl(name) {
  const url = new URL(adminUrl);
  url.pathname = `/${prefix}_${name}`;
  return url.toString();
}

module.exports = { adminUrl, databaseUrl, documentsDir, prefix };
