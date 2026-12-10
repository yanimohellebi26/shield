import { expect, test } from '@playwright/test';
import type { GameView } from '@shield/engine';

const view: GameView = {
  viewer: 'you', current: 'you', phase: 'action', turn: 1, deckCount: 48,
  discard: [], lifeOffer: null, lifeOfferTo: null, winner: null,
  players: [
    { id: 'you', name: 'Joueur', hp: 25, life: [{ id: 'j0', suit: 'S', rank: 20, joker: true }, { id: 'h5', suit: 'H', rank: 5 }],
      shield: { id: 'j1', suit: 'H', rank: -1, joker: true }, shieldPrivate: true, chargeCount: 0, lifeSwapUsed: false, eliminated: false },
    { id: 'other', name: 'Adversaire', hp: 10, life: [{ id: 'h10', suit: 'H', rank: 10 }],
      shield: { id: 'j2', suit: 'S', rank: 0, joker: true }, shieldPrivate: false, chargeCount: 0, lifeSwapUsed: false, eliminated: false },
  ],
};

for (const width of [1600, 390]) {
  test(`joker values render without negative placeholders at width ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/?speed=3');
    await page.waitForFunction(() => !!(window as any).__shield);
    await page.evaluate(v => (window as any).__shield.getState().onOnlineResume(v, []), view);
    await expect(page.locator('.shield-tag', { hasText: '?' })).toBeVisible();
    await expect(page.locator('.shield-tag', { hasText: '-1' })).toHaveCount(0);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: test.info().outputPath(`jokers-${width}.png`) });
    expect(errors).toEqual([]);
    for (const value of ['20', '0', 'unknown']) {
      const result = await page.request.get(`/cards/joker-${value}.svg`);
      expect(result.ok()).toBe(true);
    }
  });
}
