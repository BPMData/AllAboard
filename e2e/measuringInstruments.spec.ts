import { expect, test, type Page } from '@playwright/test';
import { joinRoom, uniqueRoom } from './helpers';

/** Highest ink alpha in a box given in page coordinates. */
async function inkAlpha(page: Page, box: { x: number; y: number; w: number; h: number }) {
  const content = await page.locator('.konvajs-content').first().boundingBox();
  if (!content) throw new Error('no board');
  return page.evaluate(
    ({ x, y, w, h }) => {
      let max = 0;
      for (const canvas of document.querySelectorAll<HTMLCanvasElement>('.konvajs-content canvas')) {
        const ratio = canvas.width / canvas.clientWidth || 1;
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        const data = ctx.getImageData(x * ratio, y * ratio, Math.max(1, w * ratio), Math.max(1, h * ratio)).data;
        for (let i = 3; i < data.length; i += 4) max = Math.max(max, data[i]);
      }
      return max;
    },
    { x: box.x - content.x, y: box.y - content.y, w: box.w, h: box.h }
  );
}

async function openInstrument(page: Page, name: string) {
  await page.getByRole('button', { name: 'Measuring tools' }).click();
  await page.getByRole('menuitemcheckbox', { name: new RegExp(name) }).click();
}

test('a wobbly pen stroke started on the ruler edge comes out straight along it', async ({ page }) => {
  await joinRoom(page, uniqueRoom('ruler'), 'Rita');
  await openInstrument(page, 'Ruler');
  const body = page.locator('[data-instrument="ruler"] polygon').first();
  const box = await body.boundingBox();
  if (!box) throw new Error('ruler not drawn');
  const edgeY = box.y;
  const x0 = box.x + box.width * 0.25;

  // Start just above the top edge, then wander well above it and down into the ruler.
  await page.mouse.move(x0, edgeY - 6);
  await page.mouse.down();
  const wobble = [-24, -26, 6, -22, 8, -25, -6];
  for (let i = 0; i < wobble.length; i++) {
    await page.mouse.move(x0 + (i + 1) * 40, edgeY + wobble[i], { steps: 4 });
  }
  await page.mouse.up();
  await expect(page.getByText('1 drawn')).toBeVisible();
  await page.waitForTimeout(150);

  // Ink runs in a thin line just outside the edge…
  expect(await inkAlpha(page, { x: x0 + 20, y: edgeY - 9, w: 200, h: 9 })).toBeGreaterThan(0);
  // …and nowhere the pointer wandered.
  expect(await inkAlpha(page, { x: x0 + 20, y: edgeY - 32, w: 200, h: 16 })).toBe(0);
  expect(await inkAlpha(page, { x: x0 + 20, y: edgeY + 2, w: 200, h: 12 })).toBe(0);
});

test('the ruler drags, turns with a readout, and puts away', async ({ page }) => {
  await joinRoom(page, uniqueRoom('ruler-move'), 'Rita');
  await openInstrument(page, 'Ruler');
  const options = page.getByRole('toolbar', { name: 'Ruler options' });
  await expect(options).toContainText('0°');

  const body = page.locator('[data-instrument="ruler"] polygon').first();
  const before = (await body.boundingBox())!;
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2 + 60, before.y + before.height / 2 + 80, { steps: 6 });
  await page.mouse.up();
  const after = (await body.boundingBox())!;
  expect(Math.round(after.x - before.x)).toBe(60);
  expect(Math.round(after.y - before.y)).toBe(80);
  await expect(page.getByText('0 drawn')).toBeVisible(); // dragging the ruler draws nothing

  // Swing the turn knob up above the ruler's middle: a quarter turn anticlockwise.
  const knob = (await page.locator('[aria-label="Turn ruler"]').boundingBox())!;
  const pivot = { x: after.x + after.width / 2, y: after.y + after.height / 2 };
  await page.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2);
  await page.mouse.down();
  await page.mouse.move(pivot.x + 40, pivot.y - 200, { steps: 8 });
  await page.mouse.move(pivot.x + 1, pivot.y - 250, { steps: 8 });
  await page.mouse.up();
  await expect(options).toContainText('90°');

  await page.getByRole('button', { name: 'Put away ruler' }).click();
  await expect(page.locator('[data-instrument="ruler"]')).toHaveCount(0);
});

test('the protractor measures with its arms and draws the angle as one undo step', async ({ page }) => {
  await joinRoom(page, uniqueRoom('protractor'), 'Pat');
  await openInstrument(page, 'Protractor');
  const options = page.getByRole('toolbar', { name: 'Protractor options' });
  await expect(options).toContainText('∠ 60°');

  const arm = page.getByRole('slider', { name: 'Second arm' });
  await arm.focus();
  for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowUp');
  await expect(arm).toHaveAttribute('aria-valuenow', '90');
  await expect(options).toContainText('∠ 90°');

  await options.getByRole('button', { name: /Draw angle/ }).click();
  await expect(page.getByText('3 drawn')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('0 drawn')).toBeVisible();
});

test('the set square switches to 30°/60°', async ({ page }) => {
  await joinRoom(page, uniqueRoom('setsquare'), 'Sam');
  await openInstrument(page, 'Set square');
  const options = page.getByRole('toolbar', { name: 'Set square options' });
  await options.getByRole('button', { name: '45°' }).click();
  await expect(options.getByRole('button', { name: '30°/60°' })).toBeVisible();
  await expect(page.getByRole('menuitemcheckbox', { name: /Set square/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Measuring tools' }).click();
  await expect(page.getByRole('menuitemcheckbox', { name: /Set square/ })).toHaveAttribute('aria-checked', 'true');
});
