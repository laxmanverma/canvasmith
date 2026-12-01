/* npm run dev — the Canvasmith demo (port 8901) and CapStudio (port 8000) together, one terminal.
   Each line is prefixed with which app wrote it; Ctrl+C (or either one exiting) stops both.
   CapStudio runs with AUTH_DISABLED=1 unless set otherwise: Google sign-in can't run inside the
   editor's CapStudio tab (an iframe), and locally it isn't configured anyway. */
import { spawn, execSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const DEMO_PORT = +process.env.DEMO_PORT || 8901;
const CAP_PORT = +process.env.CAPSTUDIO_PORT || 8000;

const free = (port) => new Promise((res) => {
  const s = createServer().once('error', () => res(false)).once('listening', () => s.close(() => res(true)));
  s.listen(port, '0.0.0.0');
});
for (const [name, port] of [['demo', DEMO_PORT], ['capstudio', CAP_PORT]]) {
  if (!(await free(port))) {
    console.error(`Port ${port} (${name}) is already in use — stop whatever is running there (lsof -nP -iTCP:${port} -sTCP:LISTEN) and try again.`);
    process.exit(1);
  }
}

/* the React page loads packages/react/dist — rebuild it so it matches the source */
try { execSync('node scripts/build.mjs', { cwd: root, stdio: 'inherit' }); }
catch (e) { console.error('React build failed — the plain demo still works; the React page may be stale.'); }

const procs = [];
let stopping = false;
const stopAll = (code = 0) => {
  if (stopping) return;
  stopping = true;
  for (const p of procs) if (p.exitCode === null) p.kill('SIGTERM');
  setTimeout(() => process.exit(code), 1500).unref();
};

const run = (label, color, cmd, args, env = {}) => {
  const p = spawn(cmd, args, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const tag = `\x1b[${color}m[${label}]\x1b[0m `;
  for (const s of [p.stdout, p.stderr]) createInterface({ input: s }).on('line', (l) => console.log(tag + l));
  p.on('exit', (code, sig) => {
    if (!stopping) { console.log(tag + `exited (${sig || code}) — stopping the other app too`); stopAll(code || 1); }
  });
  procs.push(p);
};

run('demo', 36, process.execPath, ['scripts/serve.mjs', String(DEMO_PORT)]);
run('capstudio', 35, 'bash', ['apps/capstudio/run.sh'], { PORT: String(CAP_PORT), AUTH_DISABLED: process.env.AUTH_DISABLED ?? '1' });

console.log(`\nEditor:    http://localhost:${DEMO_PORT}/apps/demo/index.html  (React: http://localhost:${DEMO_PORT}/apps/demo/react.html)` +
            `\nCapStudio: http://localhost:${CAP_PORT}/  (first run installs its Python packages — a few minutes)\n`);

process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));
