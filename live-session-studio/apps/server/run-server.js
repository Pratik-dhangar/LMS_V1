import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isWin = process.platform === 'win32';

const venvPyWin = path.resolve(__dirname, '.venv/Scripts/python.exe');
const venvPyPosix = path.resolve(__dirname, '.venv/bin/python');

let pythonCmd = isWin ? 'python' : 'python3';
if (fs.existsSync(venvPyWin)) {
  pythonCmd = venvPyWin;
} else if (fs.existsSync(venvPyPosix)) {
  pythonCmd = venvPyPosix;
}

const child = spawn(pythonCmd, ['-m', 'uvicorn', 'main:app', '--reload', '--port', '8002', '--host', '0.0.0.0'], {
  cwd: __dirname,
  stdio: 'inherit',
  shell: isWin,
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
