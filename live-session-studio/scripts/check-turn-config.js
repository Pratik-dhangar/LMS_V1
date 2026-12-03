import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const sourceDirs = ['apps/server/app', 'apps/web/src'];
const legacyProvider = new RegExp(['secure', 'turn'].join(''), 'i');
const staticSecret = /\b(?:TURN_SECRET|TURN_PASSWORD|TURN_CREDENTIAL)\s*[:=]\s*['"][^'"\r\n]+['"]/i;
const staticCredential = /['"]?credential['"]?\s*:\s*['"][^'"\r\n]+['"]/i;
const violations = [];

for (const directory of sourceDirs) {
  const files = await readdir(path.join(root, directory), { recursive: true, withFileTypes: true });
  for (const file of files) {
    if (!file.isFile() || !/\.(py|ts|tsx|js|jsx)$/.test(file.name) || /\.(test|spec)\./.test(file.name)) continue;
    const absolute = path.join(file.parentPath, file.name);
    const text = await readFile(absolute, 'utf8');
    if (legacyProvider.test(text) || staticSecret.test(text) || staticCredential.test(text)) violations.push(path.relative(root, absolute));
  }
}

if (violations.length) {
  process.stderr.write(`Static TURN configuration found in ${violations.join(', ')}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write('Studio source uses runtime TURN configuration.\n');
}
