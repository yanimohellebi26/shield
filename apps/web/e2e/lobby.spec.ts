import { expect, test, type Page } from '@playwright/test';

/** The lobby: waking the sleeping game server, and the choice to have games recorded or not. */
test.use({ locale: 'fr-FR' });
const NAME = 'Zebulon';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' };

/** The server looks asleep until `wake()` is called. */
async function sleepingServer(page: Page) {
  let wake = () => {};
  const awake = new Promise<void>((r) => (wake = r));
  const calls = { n: 0 };
  await page.route('**/api/health', async (route) => {
    calls.n++;
    await awake;
    await route.fulfill({ status: 204, headers: cors });
  });
  return { wake: () => wake(), calls };
}

test('a sleeping server is woken by the lobby and the table opens without a second click', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  const server = await sleepingServer(page);
  await page.goto('/');
  await expect(page.locator('.lobby .primary.big')).toBeVisible();
  expect(server.calls.n).toBe(1); // before any click
  await page.click('.tabs button >> nth=1');
  const note = page.locator('.field-note[role=status]');
  await expect(note).toContainText('environ une minute');
  await page.uncheck('.record-choice input');
  await page.click('.lobby .primary.big');
  await expect(note).toContainText('toute seule');
  await page.screenshot({ path: test.info().outputPath('waking.png') });
  server.wake();
  await expect(page.locator('.room-code')).toBeVisible({ timeout: 10_000 });
  await page.screenshot({ path: test.info().outputPath('room.png') });
  expect(errors).toEqual([]);
});

test('while the server wakes, a game against the computer starts at once and is not interrupted', async ({ page }) => {
  const server = await sleepingServer(page);
  await page.goto('/');
  await page.click('.tabs button >> nth=1');
  await page.click('.lobby .primary.big');
  await page.click('.tabs button >> nth=0');
  await page.click('.lobby .primary.big');
  await expect(page.locator('.seat-badge').first()).toBeVisible({ timeout: 15_000 });
  server.wake();
  await page.waitForTimeout(2000);
  expect(await page.evaluate(() => (window as any).__shield.getState().mode)).toBe('local');
  await expect(page.locator('.room-code')).toHaveCount(0);
});

for (const accepts of [true, false]) {
  test(`a finished local game is ${accepts ? 'sent without the name' : 'not sent unless the player agreed'}`, async ({ page }) => {
    const sent: string[] = [];
    await page.route('**/api/games', async (route) => {
      if (route.request().method() === 'POST') sent.push(route.request().postData() ?? '');
      await route.fulfill({ status: 201, headers: cors, json: { ok: true } });
    });
    await page.goto('/?speed=8');
    await page.fill('.field input >> nth=0', NAME);
    await page.click('.count:text-is("2")');
    await page.click('.lang-switch button >> nth=0');
    await expect(page.locator('.record-choice')).toContainText('sans mon nom');
    await page.click('.lang-switch button >> nth=1');
    await expect(page.locator('.record-choice')).toContainText('without my name');
    await expect(page.locator('.record-choice input')).not.toBeChecked(); // consent is never pre-ticked
    if (accepts) await page.check('.record-choice input');
    await page.click('.lobby .primary.big');
    // Plays the local seat through the store, as clicks would: attacks whenever possible.
    await page.evaluate(() => {
      const store = (window as any).__shield;
      const timer = setInterval(() => {
        const s = store.getState();
        if (s.game?.phase === 'over') return clearInterval(timer);
        if (s.busy || s.dealing || s.queue.length || !s.legal.length) return;
        if (s.game.phase === 'action' && s.game.current !== 0) return;
        s.send(s.legal.find((c: any) => c.action?.type === 'attack') ?? s.legal[0]);
      }, 50);
    });
    await expect(page.locator('.gameover-card')).toBeVisible({ timeout: 120_000 });
    await page.waitForTimeout(500);
    expect(sent).toHaveLength(accepts ? 1 : 0);
    if (accepts) {
      expect(sent[0]).not.toContain(NAME);
      expect(JSON.parse(sent[0]!).players.map((p: { name: string }) => p.name)).toEqual(['p0', 'p1']);
    }
  });
}
