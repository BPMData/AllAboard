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
  const body = page.locator('[data-instrument="ruler"] path').first();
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

test("a pen stroke started on the ruler's short end runs straight down that end", async ({ page }) => {
  await joinRoom(page, uniqueRoom('ruler-end'), 'Rita');
  await openInstrument(page, 'Ruler');
  const body = page.locator('[data-instrument="ruler"] path').first();
  const box = await body.boundingBox();
  if (!box) throw new Error('ruler not drawn');
  const edgeX = box.x;
  const y0 = box.y + box.height * 0.15;

  // Start just left of the left end, then wander off to the left and back into the ruler while moving down.
  await page.mouse.move(edgeX - 6, y0);
  await page.mouse.down();
  const wobble = [-24, 6, -22, 5, -25];
  const step = (box.height * 0.7) / wobble.length;
  for (let i = 0; i < wobble.length; i++) {
    await page.mouse.move(edgeX + wobble[i], y0 + (i + 1) * step, { steps: 4 });
  }
  await page.mouse.up();
  await expect(page.getByText('1 drawn')).toBeVisible();
  await page.waitForTimeout(150);

  const top = y0 + 4;
  const h = box.height * 0.6;
  expect(await inkAlpha(page, { x: edgeX - 9, y: top, w: 9, h })).toBeGreaterThan(0);
  expect(await inkAlpha(page, { x: edgeX - 32, y: top, w: 16, h })).toBe(0);
});

test('the ruler drags, turns with a readout, and puts away', async ({ page }) => {
  await joinRoom(page, uniqueRoom('ruler-move'), 'Rita');
  await openInstrument(page, 'Ruler');
  const options = page.getByRole('toolbar', { name: 'Ruler options' });
  await expect(options).toContainText('0°');

  const body = page.locator('[data-instrument="ruler"] path').first();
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

  // The options bar stays beside the turned ruler, not up past its far end.
  const upright = (await body.boundingBox())!;
  const bar = (await options.boundingBox())!;
  const barMid = { x: bar.x + bar.width / 2, y: bar.y + bar.height / 2 };
  const rulerMid = { x: upright.x + upright.width / 2, y: upright.y + upright.height / 2 };
  expect(Math.hypot(barMid.x - rulerMid.x, barMid.y - rulerMid.y)).toBeLessThan(upright.height / 2);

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

test('a pen inside the set square cut-out runs along its inside edge', async ({ page }) => {
  await joinRoom(page, uniqueRoom('setsquare-hole'), 'Sam');
  await openInstrument(page, 'Set square');
  const body = page.locator('[data-instrument="setSquare"] path').first();
  const box = (await body.boundingBox())!;
  // A 45° set square, right angle at the bottom left: the cut-out is the triangle scaled to 0.4 about the
  // centre of its inscribed circle, so its bottom edge is 0.6 of that circle's radius above the outside edge.
  const size = box.width;
  const r = size / (2 + Math.SQRT2);
  const holeBottom = box.y + box.height - 0.6 * r;
  const holeLeft = box.x + 0.6 * r;
  const x0 = holeLeft + 0.4 * size * 0.25;

  await page.mouse.move(x0, holeBottom - 6);
  await page.mouse.down();
  const wobble = [-12, -16, -5, -14, -8];
  for (let i = 0; i < wobble.length; i++) {
    await page.mouse.move(x0 + (i + 1) * 8, holeBottom + wobble[i], { steps: 3 });
  }
  await page.mouse.up();
  await expect(page.getByText('1 drawn')).toBeVisible();
  await page.waitForTimeout(150);

  // Ink hugs the inside of the cut-out's bottom edge…
  expect(await inkAlpha(page, { x: x0 + 4, y: holeBottom - 9, w: 30, h: 8 })).toBeGreaterThan(0);
  // …and is not where the pointer wandered higher up in the hole.
  expect(await inkAlpha(page, { x: x0 + 4, y: holeBottom - 20, w: 30, h: 8 })).toBe(0);
});

test('the protractor resizes from its own handle and a pen traces round its rim', async ({ page }) => {
  await joinRoom(page, uniqueRoom('protractor-rim'), 'Pat');
  await openInstrument(page, 'Protractor');
  const body = page.locator('[data-instrument="protractor"] path').first();
  const before = (await body.boundingBox())!;
  const centreBox = (await page.locator('[aria-label="Move protractor by its centre"]').boundingBox())!;
  const centre = { x: centreBox.x + centreBox.width / 2, y: centreBox.y + centreBox.height / 2 };

  // Pull the resize handle 25% further from the centre: the protractor grows by about as much.
  const grip = (await page.locator('[aria-label="Resize protractor"]').boundingBox())!;
  const from = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(centre.x + (from.x - centre.x) * 1.25, centre.y + (from.y - centre.y) * 1.25, { steps: 6 });
  await page.mouse.up();
  const after = (await body.boundingBox())!;
  const growth = after.width / before.width;
  expect(growth).toBeGreaterThan(1.15);
  expect(growth).toBeLessThan(1.35);
  await expect(page.getByRole('slider', { name: 'First arm' })).toHaveAttribute('aria-valuenow', '0');
  await expect(page.getByText('0 drawn')).toBeVisible();

  // Trace from 100° round to 140°, wobbling in and out of the rim.
  const radius = after.width / 2;
  const at = (deg: number, dist: number) => ({
    x: centre.x + Math.cos((deg * Math.PI) / 180) * dist,
    y: centre.y - Math.sin((deg * Math.PI) / 180) * dist,
  });
  const start = at(100, radius + 5);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (let deg = 104, i = 0; deg <= 140; deg += 4, i++) {
    const p = at(deg, radius + (i % 2 ? 14 : -6));
    await page.mouse.move(p.x, p.y, { steps: 2 });
  }
  await page.mouse.up();
  await expect(page.getByText('1 drawn')).toBeVisible();
  await page.waitForTimeout(150);

  const on = at(120, radius + 3);
  expect(await inkAlpha(page, { x: on.x - 4, y: on.y - 4, w: 8, h: 8 })).toBeGreaterThan(0);
  const off = at(120, radius + 24);
  expect(await inkAlpha(page, { x: off.x - 4, y: off.y - 4, w: 8, h: 8 })).toBe(0);
});
