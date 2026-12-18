// Builds the web app as a standalone Node server for the RestroPro Server app.
//   npm run build:server   ->   .next/standalone/  (run with:  node server.js)
// Next's standalone output does not copy .next/static and public/, so this script does.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
// Start clean: a leftover .next from the normal build would keep pages compiled WITHOUT NEXT_PUBLIC_RP_LOCAL (no owner-login skip).
fs.rmSync(path.join(root, '.next'), { recursive: true, force: true });
const run = spawnSync('npx', ['next', 'build'], {
  cwd: root, stdio: 'inherit', shell: true,
  env: { ...process.env, RP_STANDALONE: '1', NEXT_PUBLIC_RP_LOCAL: '1' },   // NEXT_PUBLIC_RP_LOCAL: only the server build skips the owner login
});
if (run.status !== 0) process.exit(run.status || 1);

const out = path.join(root, '.next', 'standalone');
if (!fs.existsSync(path.join(out, 'server.js'))) {
  console.error('Build finished but .next/standalone/server.js was not found.');
  process.exit(1);
}
// SECURITY: Next copies the project's .env files into the standalone folder. They hold the cloud's service-role key, database
// password and tokens, and must never be installed on a restaurant's PC (the supervisor gives the web app the few variables it needs).
for (const f of fs.readdirSync(out)) if (f.startsWith('.env')) { fs.rmSync(path.join(out, f), { force: true }); console.log('Removed ' + f + ' from the server build (secrets).'); }
fs.cpSync(path.join(root, '.next', 'static'), path.join(out, '.next', 'static'), { recursive: true });
if (fs.existsSync(path.join(root, 'public'))) fs.cpSync(path.join(root, 'public'), path.join(out, 'public'), { recursive: true });
console.log('\nServer build ready: ' + out);
