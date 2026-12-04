import type { BrowserContext, Page } from '@playwright/test';

export interface RoomAndPair {
  roomId: string;
  trainerToken: string;
  learnerToken: string;
  learnerJoinCode: string;
  apiBaseUrl: string;
}

export async function authenticateContext(context: BrowserContext, roomId: string, token: string, role: 'trainer' | 'learner') {
  await context.addInitScript(({ id, auth }) => {
    sessionStorage.setItem(`lss_auth_${id}`, JSON.stringify(auth));
  }, { id: roomId, auth: { token, role } });
}

export function getE2EApiUrl(): string {
  return process.env['E2E_API_URL'] || 'http://127.0.0.1:18000';
}

export async function createRoomAndPair(apiBaseUrl = getE2EApiUrl(), admit = true): Promise<RoomAndPair> {
  const createRes = await fetch(`${apiBaseUrl}/api/v2/rooms`, { method: 'POST' });
  if (!createRes.ok) {
    throw new Error(`createRoom failed: ${createRes.status} ${await createRes.text()}`);
  }
  const { roomId, trainerToken, learnerJoinCode } = (await createRes.json()) as {
    roomId: string;
    trainerToken: string;
    learnerJoinCode: string;
  };

  const joinRes = await fetch(`${apiBaseUrl}/api/v2/rooms/${encodeURIComponent(roomId)}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ joinCode: learnerJoinCode, displayName: 'Learner' }),
  });
  if (!joinRes.ok) {
    throw new Error(`joinRoom failed: ${joinRes.status} ${await joinRes.text()}`);
  }
  const { learnerToken } = (await joinRes.json()) as { learnerToken: string };

  if (admit) {
    const admitRes = await fetch(`${apiBaseUrl}/api/v2/rooms/${encodeURIComponent(roomId)}/admit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${trainerToken}` },
    });
    if (!admitRes.ok) {
      throw new Error(`admitLearner failed: ${admitRes.status} ${await admitRes.text()}`);
    }
  }

  return { roomId, trainerToken, learnerToken, learnerJoinCode, apiBaseUrl };
}

export async function resetStudioZoom(page: Page) {
  await page.getByRole('button', { name: 'Zoom presets', exact: true }).click();
  await page.getByRole('button', { name: 'Reset zoom to 100 percent', exact: true }).click();
  await page.keyboard.press('Escape');
  await expectZoomSettled(page);
}

async function expectZoomSettled(page: Page) {
  await page.waitForFunction(() => Math.abs((window.__SESSION_RUNTIME__?.boardStore.getState().camera.scale ?? 0) - 1) < .00001);
}
