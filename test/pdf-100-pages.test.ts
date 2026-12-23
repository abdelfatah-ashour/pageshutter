import { afterAll, beforeAll, expect, test } from 'vitest';
import { createCapturer, type Capturer } from '../src/index.ts';
import { BOXES, WORDS } from './all-elements.ts';
import { readPng, startFixture, type Fixture } from './helpers.ts';
import { readPdf } from './read-pdf.ts';

type Pixels = (x: number, y: number) => number[];

let site: Fixture;
let capturer: Capturer;
beforeAll(async () => {
  site = await startFixture();
  capturer = await createCapturer({ sandbox: !process.env.NO_SANDBOX });
});
afterAll(async () => {
  await capturer?.close();
  site?.close();
});

const CELL = 20;
/** Most that a colour channel of a cell may differ, out of 255. */
const TOLERANCE = 40;

/**
 * Average colour of every 20x20 pixel cell in a box, as one flat list of channels. Averages hide the small differences
 * in how text edges are smoothed. Every other pixel is enough for that.
 */
function cells(pixel: Pixels, { x, y, width, height }: (typeof BOXES)[number], dx = 0, dy = 0): number[] {
  const result: number[] = [];
  for (let top = y + dy; top < y + dy + height; top += CELL) {
    for (let left = x + dx; left < x + dx + width; left += CELL) {
      let [r, g, b] = [0, 0, 0];
      for (let py = top; py < top + CELL; py += 2) {
        for (let px = left; px < left + CELL; px += 2) {
          const colour = pixel(px, py);
          r += colour[0]!;
          g += colour[1]!;
          b += colour[2]!;
        }
      }
      const count = (CELL / 2) ** 2;
      result.push(r / count, g / count, b / count);
    }
  }
  return result;
}

const largest = (a: number[], b: number[]): number => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));

/** Printing rounds the layout to whole pixels, so an element may be up to 2 pixels off. */
function difference(pixel: Pixels, box: (typeof BOXES)[number], expected: number[]): number {
  let best = largest(cells(pixel, box), expected);
  for (let dx = -2; dx <= 2 && best > TOLERANCE; dx++) {
    for (let dy = -2; dy <= 2 && best > TOLERANCE; dy++) best = Math.min(best, largest(cells(pixel, box, dx, dy), expected));
  }
  return best;
}

test('100 pages with every kind of element look like the screen', async () => {
  const videoReady = () => [...document.querySelectorAll('video.live')].every((v) => (v as HTMLVideoElement).readyState >= 2);
  const options = { waitFor: videoReady, timeout: 150_000 };
  const [screen, shot] = await Promise.all([
    capturer.capture(`${site.url}/all-elements?pages=1`, { ...options, fullPage: true }),
    capturer.capture(`${site.url}/all-elements?pages=100`, { ...options, type: 'pdf' }),
  ]);
  expect(shot.pages).toBe(100);
  const pdf = await readPdf(shot.buffer);
  expect(pdf.pages).toBe(100);

  const onScreen = readPng(screen.buffer);
  const expected = BOXES.map((box) => cells(onScreen, box));
  // If an element were missing from the PDF, the comparison below has to notice it.
  const blank = expected[0]!.map(() => 255);
  expect(BOXES.filter((_, i) => largest(expected[i]!, blank) <= TOLERANCE).map((box) => box.name)).toEqual([]);

  const problems: string[] = [];
  for (let page = 1; page <= 100; page++) {
    const text = (await pdf.text(page)).normalize('NFKC');
    for (const word of [`Page ${page} of 100`, ...WORDS]) if (!text.includes(word)) problems.push(`page ${page}: no text "${word}"`);
    if (!(await pdf.links(page)).includes(`https://example.com/${page}`)) problems.push(`page ${page}: the link does not work`);
    const pixel = await pdf.draw(page, 1280);
    BOXES.forEach((box, i) => {
      const off = difference(pixel, box, expected[i]!);
      if (off > TOLERANCE) problems.push(`page ${page}: ${box.name} looks different (${Math.round(off)})`);
    });
  }
  await pdf.close();
  expect(problems).toEqual([]);
}, 180_000);
