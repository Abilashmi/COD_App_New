// Generates the Prisma client for the session table (used as the `predev` step of `shopify app dev`).
//
// On Windows, `prisma generate` cannot replace query_engine-windows.dll.node while another running
// process (for example an already-running dev server) has it open, and fails with EPERM. If the
// client is already generated that is harmless, so this step then succeeds with a note instead of
// stopping `app dev`. Any other failure, or a missing client, still fails.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const result = spawnSync('npx', ['prisma', 'generate', '--schema=prisma/session/schema.prisma'], {
  encoding: 'utf8',
  shell: process.platform === 'win32',
});
process.stdout.write(result.stdout || '');
process.stderr.write(result.stderr || '');
if (result.status === 0) process.exit(0);

const output = `${result.stdout}\n${result.stderr}`;
const locked = /EPERM|EBUSY/.test(output) && /query_engine/.test(output);
const alreadyGenerated = fs.existsSync('node_modules/.prisma/client/index.js');
if (locked && alreadyGenerated) {
  console.warn('\n[prisma-generate] Engine file is in use by another running process; keeping the existing client.');
  process.exit(0);
}
process.exit(result.status || 1);
