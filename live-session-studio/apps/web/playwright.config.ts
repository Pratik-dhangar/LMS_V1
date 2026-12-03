import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const useServer = process.env['TRANSPORT'] === 'server';
const apiPort = process.env['E2E_API_PORT'] || '18000';
const apiUrl = `http://127.0.0.1:${apiPort}`;
const webPort = process.env['E2E_WEB_PORT'] || '5174';
const webUrl = `http://127.0.0.1:${webPort}`;
process.env['E2E_API_URL'] = apiUrl;

const serverDir = path.resolve(__dirname, '../server');
const venvPyWin = path.join(serverDir, '.venv/Scripts/python.exe');
const venvPyPosix = path.join(serverDir, '.venv/bin/python');
const pythonExe = fs.existsSync(venvPyWin)
  ? venvPyWin
  : fs.existsSync(venvPyPosix)
    ? venvPyPosix
    : 'python';

const testDbUrl = process.env['TEST_DATABASE_URL'];

export default defineConfig({
  testDir: './e2e',
  snapshotPathTemplate: '{testDir}/snapshots/{testFilePath}/{arg}{ext}',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : useServer ? 1 : undefined,
  reporter: 'list',
  use: {
    baseURL: webUrl,
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    ...(useServer
      ? [
          {
            command: `"${pythonExe}" -m uvicorn e2e_app:app --host 127.0.0.1 --port ${apiPort}`,
            cwd: serverDir,
            url: `${apiUrl}/readyz`,
            reuseExistingServer: false,
            timeout: 30000,
            env: {
              ...process.env,
              ...(testDbUrl ? { DATABASE_URL: testDbUrl, TEST_DATABASE_URL: testDbUrl } : {}),
              JWT_SECRET: randomBytes(32).toString('hex'),
              TURN_SECRET: randomBytes(32).toString('hex'),
              TURN_URLS: '',
              ENABLE_DEV_AUTH: 'false',
              BACKEND_CORS_ORIGINS: JSON.stringify([webUrl]),
            },
          },
        ]
      : []),
    {
      command: `npm run dev -- --port ${webPort} --strictPort`,
      url: webUrl,
      reuseExistingServer: !process.env.CI && !useServer,
      timeout: 30000,
      env: {
        ...process.env,
        VITE_API_URL: apiUrl,
      },
    },
  ],
});
