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
