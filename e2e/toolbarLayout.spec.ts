/**
 * The top toolbar is one wrapping strip of groups. At any width the groups should flow to fill each line (no line
 * left half empty while a later group would have fit), no group should split across lines, and nothing should be
 * cut off. Screenshots of every size are attached to the Playwright report.
 */
import { expect, test, type Page } from '@playwright/test';
import { joinRoom, uniqueRoom } from './helpers';

const PIN = '4829';

const SIZES = [
  { name: 'MacBook Air 1440', width: 1440, height: 900 },
  { name: 'MacBook Air 1280', width: 1280, height: 800 },
  { name: 'iPad sideways', width: 1024, height: 768 },
  { name: 'iPad upright', width: 768, height: 1024 },
  { name: 'phone', width: 390, height: 844 },
];

type Box = { left: number; right: number; top: number; bottom: number; label: string };

/** The strip's flex items (looking through `display: contents` wrappers) and the strip's inner edges. */
async function stripLayout(page: Page) {
  return page.locator('[data-keep-note="true"]').evaluate((bar) => {
    const items: Element[] = [];
    const walk = (el: Element) => {
      for (const child of Array.from(el.children)) {
        const display = getComputedStyle(child).display;
        if (display === 'none') continue;
        if (display === 'contents') walk(child);
        else items.push(child);
      }
    };
    walk(bar);
    const style = getComputedStyle(bar);
    const outer = bar.getBoundingClientRect();
    const boxes = items
      .map((el) => {
        const r = el.getBoundingClientRect();
        const label = (el.textContent || el.getAttribute('title') || el.tagName).trim().slice(0, 30);
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, label };
      })
      .filter((b) => b.right - b.left > 0);
    return {
      boxes,
      innerLeft: outer.left + parseFloat(style.paddingLeft),
      innerRight: outer.right - parseFloat(style.paddingRight),
      columnGap: parseFloat(style.columnGap) || 0,
      height: outer.height,
    };
  });
}

/** Group the strip's items into lines by their vertical overlap. */
function toLines(boxes: Box[]) {
  const lines: Box[][] = [];
  for (const b of boxes) {
    const line = lines.find((l) => b.top < l[0].bottom - 2 && b.bottom > l[0].top + 2);
    if (line) line.push(b);
    else lines.push([b]);
  }
  return lines.map((l) => l.sort((a, b) => a.left - b.left));
}

async function sameLine(page: Page, a: string, b: string) {
  const bar = page.locator('[data-keep-note="true"]');
  const boxA = await bar.getByRole('button', { name: a, exact: true }).boundingBox();
  const boxB = await bar.getByRole('button', { name: b, exact: true }).boundingBox();
  expect(boxA, a).not.toBeNull();
  expect(boxB, b).not.toBeNull();
  expect(Math.abs(boxA!.y - boxB!.y), `${a} and ${b} share a line`).toBeLessThan(4);
}

for (const role of ['student', 'teacher'] as const) {
  for (const size of SIZES) {
    test(`${role} toolbar packs its groups at ${size.name} (${size.width}px)`, async ({ browser }, testInfo) => {
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height } });
      const page = await context.newPage();
      await joinRoom(
        page,
        uniqueRoom('pack'),
        role === 'teacher' ? 'Ms T' : 'Alex',
        role === 'teacher' ? PIN : undefined
      );
      if (size.width < 640) await page.getByRole('button', { name: 'Show tools' }).click(); // phones start folded
      await expect(page.locator('#brush-size-slider')).toBeVisible();

      const bar = page.locator('[data-keep-note="true"]');
      {
        const l = await stripLayout(page);
        console.log(
          `LAYOUT ${role} ${size.width} inner=${Math.round(l.innerRight - l.innerLeft)} h=${l.height} ` +
            toLines(l.boxes)
              .map((line) =>
                line.map((b) => `${b.label.replace(/\s+/g, ' ')}=${Math.round(b.right - b.left)}`).join(' | ')
              )
              .join(' // ')
        );
      }
      await testInfo.attach(`${role} ${size.name}`, {
        body: await bar.screenshot(),
        contentType: 'image/png',
      });

      // Groups stay whole.
      await sameLine(page, 'Undo', 'Redo');
      await sameLine(page, 'Save class work', 'Export PNG');
      const swatchTops = await page
        .locator('[title="Pick any custom color"]')
        .locator('xpath=ancestor::div[contains(@class,"gap-1")][1]')
        .locator('button')
        .evaluateAll((els) =>
          els.map((el) => {
            const r = el.getBoundingClientRect();
            return Math.round(r.top + r.height / 2); // centers: the selected swatch is scaled up
          })
        );
      expect(new Set(swatchTops).size, 'colors share a line').toBe(1);

      // No toolbar button is cut off.
      const cutOff = await bar.evaluate((el) =>
        Array.from(el.querySelectorAll('button'))
          .filter((b) => {
            const r = b.getBoundingClientRect();
            return r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1);
          })
          .map((b) => (b.textContent || b.title || '?').trim())
      );
      expect(cutOff).toEqual([]);

      // Packed: no line ends with room to spare for the first group of the line after it.
      const layout = await stripLayout(page);
      const lines = toLines(layout.boxes);
      for (let i = 0; i + 1 < lines.length; i++) {
        const spare = layout.innerRight - lines[i][lines[i].length - 1].right - layout.columnGap;
        const next = lines[i + 1][0];
        expect(next.right - next.left, `"${next.label}" would fit on line ${i + 1}`).toBeGreaterThan(spare);
      }

      // Switching tools doesn't reshuffle the bar (labels keep their widest width).
      if (size.width >= 640) {
        const before = await stripLayout(page);
        await page.getByTitle(/Personal Eraser \[E\]/).click();
        await page.getByTitle(/^Highlighter Mode/).click();
        const after = await stripLayout(page);
        expect(after.height).toBe(before.height);
        expect(after.boxes.map((b) => Math.round(b.left))).toEqual(before.boxes.map((b) => Math.round(b.left)));
      }

      await context.close();
    });
  }
}
