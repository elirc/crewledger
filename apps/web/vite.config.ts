import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const source = (name: string) =>
  fileURLToPath(new URL(`../../packages/${name}/src/index.ts`, import.meta.url));
const api = process.env.API_URL ?? 'http://localhost:4110';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@crewledger/contracts': source('contracts'),
      '@crewledger/money': source('money'),
    },
  },
  server: {
    port: 5180,
    strictPort: true,
    proxy: { '/api': api, '/health': api, '/documents': api },
  },
});
