// Starts everything except the databases. Run `docker compose up -d postgres redis mailpit`
// first, or point .env at your own. Ctrl+C stops all of it.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const require = createRequire(import.meta.url);
if (!existsSync(join(root, '.env'))) {
  console.error('There is no .env yet. Copy .env.example to .env first.');
  process.exit(1);
}

const tsc = require.resolve('typescript/bin/tsc');
const node = (...args) => [process.execPath, args];
const watch = (entry) => node('--env-file=.env', '--watch', '--enable-source-maps', entry);

console.log('Building once before starting...');
const first = spawnSync(process.execPath, [tsc, '-b'], { cwd: root, stdio: 'inherit' });
if (first.status !== 0) process.exit(first.status ?? 1);

const vite = join(root, 'apps/web/node_modules/vite/bin/vite.js');
const tasks = {
  tsc: node(tsc, '-b', '--watch', '--preserveWatchOutput'),
  api: watch('apps/api/dist/main.js'),
  worker: watch('apps/api/dist/worker.js'),
  web: node(vite, 'apps/web'),
};

const children = Object.entries(tasks).map(([name, [command, args]]) => {
  const child = spawn(command, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', (text) => {
      for (const line of text.split('\n')) if (line.trim()) console.log(`[${name}] ${line}`);
    });
  }
  child.on('exit', (code) => console.log(`[${name}] exited with ${code}`));
  return child;
});
const stop = () => children.forEach((child) => child.kill());
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
