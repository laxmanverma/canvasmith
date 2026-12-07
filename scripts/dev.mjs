/* npm run dev — the whole app on ONE port: the Canvasmith editor, and CapStudio's Video editor and Caption
   studio, served as plain static files (scripts/serve-site.mjs), laid out as on the deployed site.
   http://localhost:8901/            the editor (logo menu: Video editor, Caption studio)
   http://localhost:8901/apps/demo/react.html   the React version (rebuilt on each start)
   Ctrl+C stops it. Files are re-checked on each reload. PORT=… picks another port.
   (npm run demo = the editor alone;) */
import { spawn, execSync } from 'node:child_process';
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

const p = spawn(process.execPath, ['scripts/serve-site.mjs'], { cwd: root, env: { ...process.env, PORT: String(PORT) }, stdio: 'inherit' });
console.log(`\nOpen http://localhost:${PORT}/   (React version: http://localhost:${PORT}/apps/demo/react.html)\n`);
p.on('exit', (code, sig) => { console.log(`server exited (${sig || code})`); process.exit(code || 0); });
const stop = () => { if (p.exitCode === null) p.kill('SIGTERM'); setTimeout(() => process.exit(0), 1500).unref(); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
