import { expect, test, type Page } from '@playwright/test';

/** What a newcomer meets: the guided game, quick play with strangers, an invitation link, leaving. */
test.use({ locale: 'fr-FR' });
const state = (p: Page) => p.evaluate(() => (window as any).__shield.getState());

test('the guided game opens on the player, explains the table and never blocks a move', async ({ page }) => {
  await page.goto('/?speed=4');
  await page.uncheck('.record-choice input');
  await page.click('.learn');
  await expect(page.locator('.coach.intro')).toContainText('HP au total', { timeout: 20_000 });
  for (let i = 0; i < 3; i++) await page.click('.coach .primary');
  await expect(page.locator('.coach')).toContainText('Charger');
  await page.click('.act.charge');
  await expect.poll(async () => (await state(page)).shown.players.find((p: any) => p.chargeCount > 0) !== undefined).toBe(true);
  // Leaving a running game asks first.
  await page.click('.topbar .tools button >> nth=-1');
  await page.click('.modal .primary');
  await expect(page.locator('.seat-badge').first()).toBeVisible();
  await page.click('.topbar .tools button >> nth=-1');
  await page.click('.modal .ghost');
  await expect(page.locator('.lobby')).toBeVisible();
});

test('the computer level is kept and written in the game', async ({ page }) => {
  await page.goto('/');
  await page.click('.levels button >> nth=2');
  await page.reload();
  await expect(page.locator('.levels button >> nth=2')).toHaveAttribute('aria-checked', 'true');
});

test('the former hard level, kept by the browser, becomes the trained opponent', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('shield.level', JSON.stringify('hard')));
  await page.goto('/');
  await expect(page.locator('.levels button >> nth=2')).toHaveAttribute('aria-checked', 'true');
});

test('quick play seats two strangers together and starts by itself, without free text', async ({ browser }) => {
  const open = async (name: string) => {
    const page = await (await browser.newContext({ locale: 'fr-FR' })).newPage();
    await page.goto('/');
    await page.click('.tabs button >> nth=1');
    await page.fill('.field input >> nth=0', name);
    await page.uncheck('.record-choice input');
    await page.click('.quick');
    await expect(page.locator('.room-start')).toContainText('Départ dans');
    return page;
  };
  const a = await open('Ana');
  const b = await open('Ben');
  expect((await a.locator('.room-code').innerText()).slice(0, 9)).toBe((await b.locator('.room-code').innerText()).slice(0, 9));
  await expect(a.locator('.room-players')).toContainText('Ben');
  await expect(a.locator('.chat input')).toHaveCount(0);
  await expect(a.locator('.seat-badge').first()).toBeVisible({ timeout: 40_000 });
  await expect(b.locator('.seat-badge').first()).toBeVisible({ timeout: 10_000 });
});

test('an invitation link opens the online tab with its code', async ({ page }) => {
  await page.goto('/?table=ABCDE');
  await expect(page.locator('.code-input')).toHaveValue('ABCDE');
});

test('the trained opponent is downloaded on demand and plays', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => void (r.url().includes('/ai/agent.bin') && asked.push(r.url())));
  await page.goto('/?speed=4');
  await page.uncheck('.record-choice input');
  expect(asked).toHaveLength(0);
  await expect(page.locator('.levels button')).toHaveText(['Facile', 'Normal', 'Difficile']);
  await page.click('.levels button >> nth=2');
  await expect(page.locator('.lobby')).toContainText('réseau de neurones');
  await expect.poll(() => asked.length).toBe(1);
  await page.screenshot({ path: 'test-results/ia.png' });
  await page.click('.primary.big');
  await expect(page.locator('.seat-badge').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.act.charge')).toBeEnabled({ timeout: 40_000 });
  await page.click('.act.charge');
  // The three trained opponents answer, and the turn comes back.
  await expect.poll(async () => (await state(page)).shown.turn, { timeout: 40_000 }).toBeGreaterThan(3);
});

test('without WebGL the table is replaced by an explanation that leads back to the menu', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext as (...args: unknown[]) => unknown;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return type.startsWith('webgl') ? null : original.call(this, type, ...rest);
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
  await page.goto('/');
  await page.click('.primary.big');
  await expect(page.getByRole('dialog')).toContainText('WebGL 2');
  await page.screenshot({ path: 'test-results/no-webgl.png' });
  await page.getByRole('button', { name: 'Retour au menu' }).click();
  await expect(page.locator('.lobby')).toBeVisible();
  expect(errors).toEqual([]);
});

test('an error while drawing the table leads back to the menu', async ({ page }) => {
  await page.goto('/');
  await page.click('.primary.big');
  await expect(page.locator('.seat-badge').first()).toBeVisible({ timeout: 40_000 });
  await page.evaluate(() => (window as any).__shield.setState({ shown: { players: null } }));
  await expect(page.getByRole('dialog')).toContainText('La table s’est arrêtée');
  await page.screenshot({ path: 'test-results/table-stopped.png' });
  await page.getByRole('button', { name: 'Retour au menu' }).click();
  await expect(page.locator('.lobby')).toBeVisible();
  // A new game gets a working table.
  await page.click('.primary.big');
  await expect(page.locator('.seat-badge').first()).toBeVisible({ timeout: 40_000 });
});
