import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';

console.log('===================================================');
console.log('  Live Session Studio Monorepo Dev Runner');
console.log('  Web:    http://127.0.0.1:5174');
console.log('  Server: http://127.0.0.1:8002');
console.log('===================================================\n');

const npmCmd = isWin ? 'npm.cmd' : 'npm';

// 1. Start Server
const serverProc = spawn(npmCmd, ['run', 'dev:server'], {
  cwd: repoRoot,
  stdio: 'inherit',
  shell: isWin,
});

// 2. Start Web
const webProc = spawn(npmCmd, ['run', 'dev:web'], {
  cwd: repoRoot,
  stdio: 'inherit',
  shell: isWin,
});

function cleanup() {
  console.log('\nStopping servers...');
  serverProc.kill('SIGINT');
  webProc.kill('SIGINT');
  process.exit(0);
}

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
