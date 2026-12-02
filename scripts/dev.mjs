/* npm run dev — the whole app on ONE port: the Canvasmith editor, CapStudio's Video editor and Caption
   studio, and CapStudio's API, served by the same server the deployed site uses (deploy/site_app.py).
   http://localhost:8901/            the editor (logo menu: Video editor, Caption studio)
   http://localhost:8901/apps/demo/react.html   the React version (rebuilt on each start)
   Ctrl+C stops it. Editor files are re-checked on each reload; CapStudio's Python restarts itself
   when it changes. CapStudio runs with AUTH_DISABLED=1 unless set otherwise: Google sign-in can't run
   inside the editor's frames, and locally it isn't configured anyway. PORT=… picks another port.
   (npm run demo = the editor alone, static; npm run capstudio = CapStudio alone on :8000.) */
import { spawn, execSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const PORT = +process.env.PORT || +process.env.DEMO_PORT || 8901;

const free = (port) => new Promise((res) => {
  const s = createServer().once('error', () => res(false)).once('listening', () => s.close(() => res(true)));
  s.listen(port, '0.0.0.0');
});
if (!(await free(PORT))) {
  console.error(`Port ${PORT} is already in use — stop whatever is running there (lsof -nP -iTCP:${PORT} -sTCP:LISTEN) or pick another with PORT=… and try again.`);
  process.exit(1);
}

/* the React page loads packages/react/dist — rebuild it so it matches the source */
try { execSync('node scripts/build.mjs', { cwd: root, stdio: 'inherit' }); }
catch (e) { console.error('React build failed — the plain editor still works; the React page may be stale.'); }

const p = spawn('bash', ['apps/capstudio/run.sh'], {
  cwd: root,
  env: {
    ...process.env,
    PORT: String(PORT),
    SITE_APP: `${root}deploy`,          // run.sh's one-port mode (see apps/capstudio/run.sh)
    CANVASMITH_DIR: root.replace(/\/$/, ''),
    AUTH_DISABLED: process.env.AUTH_DISABLED ?? '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const tag = '\x1b[36m[app]\x1b[0m ';
for (const s of [p.stdout, p.stderr]) createInterface({ input: s }).on('line', (l) => console.log(tag + l));
p.on('exit', (code, sig) => { console.log(tag + `exited (${sig || code})`); process.exit(code || 0); });

console.log(`\nOpen http://localhost:${PORT}/   (React version: http://localhost:${PORT}/apps/demo/react.html)` +
            `\nFirst run installs CapStudio's Python packages — a few minutes.\n`);

const stop = () => { if (p.exitCode === null) p.kill('SIGTERM'); setTimeout(() => process.exit(0), 1500).unref(); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
