const { rmSync } = require('node:fs');
const { Client } = require('pg');
const { adminUrl, documentsDir, prefix } = require('./names');

module.exports = async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  const { rows } = await admin.query('SELECT datname FROM pg_database WHERE datname LIKE $1', [
    `${prefix}%`,
  ]);
  for (const { datname } of rows) await admin.query(`DROP DATABASE "${datname}" WITH (FORCE)`);
  await admin.end();
  rmSync(documentsDir, { recursive: true, force: true });
};
