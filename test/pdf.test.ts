import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createCapturer, type Capturer } from '../src/index.ts';
import { BLUE, GREEN, RED, startFixture, type Fixture } from './helpers.ts';
import { drawOnMac, readPdf } from './read-pdf.ts';

let site: Fixture;
let capturer: Capturer;
beforeAll(async () => {
  site = await startFixture();
  capturer = await createCapturer({ sandbox: !process.env.NO_SANDBOX, concurrency: process.env.CI ? 2 : 6 });
});
afterAll(async () => {
  await capturer?.close();
  site?.close();
});

describe.concurrent('pdf output', () => {
  test('exports a page as a PDF with its text', async () => {
    const shot = await capturer.capture(`${site.url}/red`, { type: 'pdf' });
    expect(shot).toMatchObject({ type: 'pdf', status: 200, url: `${site.url}/red` });
    const pdf = await readPdf(shot.buffer);
    expect(pdf.pages).toBe(1);
    expect(await pdf.text(1)).toBe('Red');
  });

  test('looks as it does on screen, with backgrounds', async () => {
    const { buffer } = await capturer.capture(`${site.url}/print-styles`, { type: 'pdf' });
    const pixel = await (await readPdf(buffer)).draw(1, 794);
    expect(pixel(400, 100)).toEqual(GREEN);
    expect(pixel(790, 1118)).toEqual(GREEN); // Up to the edges of the paper.
  });

  test('can use the print styles instead, at the width of the paper', async () => {
    const { buffer } = await capturer.capture(`${site.url}/print-styles`, { type: 'pdf', media: 'print' });
    expect((await (await readPdf(buffer)).draw(1, 794))(400, 100)).toEqual(RED);
    const wide = await capturer.capture(`${site.url}/responsive`, { type: 'pdf', media: 'print' });
    expect(await (await readPdf(wide.buffer)).text(1)).toBe('tablet');
  });

  test('a fixed header is drawn once, where it is on screen, and never over later pages', async () => {
    const { buffer } = await capturer.capture(`${site.url}/fixed`, { type: 'pdf' });
    const pdf = await readPdf(buffer);
    expect(pdf.pages).toBe(3);
    expect(await pdf.text(1)).toContain('HEADER');
    expect(await pdf.text(2)).not.toMatch(/HEADER|COOKIES/);
    const [first, second] = [await pdf.draw(1, 1280), await pdf.draw(2, 1280)];
    for (const x of [100, 1270]) {
      expect(first(x, 50)).toEqual(RED);
      expect(first(x, 770)).toEqual(BLUE); // The default window is 800px high, so the bar covers 740 to 800.
      expect(first(x, 735)).not.toEqual(BLUE);
      expect(second(x, 20)).not.toEqual(RED);
    }
  });

  test('an animation is exported at its end', async () => {
    const pixel = await (await readPdf((await capturer.capture(`${site.url}/animated`, { type: 'pdf' })).buffer)).draw(1, 1280);
    expect(pixel(50, 50)).toEqual(GREEN);
  });

  test('a right-to-left page is not shifted or cut off', async () => {
    const pixel = await (await readPdf((await capturer.capture(`${site.url}/rtl`, { type: 'pdf' })).buffer)).draw(1, 1280);
    expect(pixel(1030, 100)).toEqual(BLUE); // The box covers 980 to 1080.
    expect(pixel(970, 100)).not.toEqual(BLUE);
    expect(pixel(1090, 100)).not.toEqual(BLUE);
  });

  test('a fixed element outside the window stays out of the PDF and does not shrink the page', async () => {
    const pdf = await readPdf((await capturer.capture(`${site.url}/parked`, { type: 'pdf' })).buffer);
    expect(await pdf.text(1)).not.toContain('PARKED');
    expect((await pdf.draw(1, 1280))(630, 50)).toEqual(BLUE);
  });

  test.each([['/carousel', 10], ['/centred', 200]])('%s: what does not stick out on screen does not shrink the page', async (path, left) => {
    const pixel = await (await readPdf((await capturer.capture(site.url + path, { type: 'pdf' })).buffer)).draw(1, 1280);
    expect(pixel(630, 50)).toEqual(BLUE);
    expect(pixel(650, 50)).not.toEqual(BLUE);
    for (const x of [left, 640, 1080]) expect(pixel(x, 200)).toEqual(RED);
  });

  test('a page that is wider than the window is shrunk until all of it fits', async () => {
    const pixel = await (await readPdf((await capturer.capture(`${site.url}/wide`, { type: 'pdf' })).buffer)).draw(1, 1280);
    for (const x of [5, 630]) expect(pixel(x, 50)).toEqual(BLUE);
    for (const x of [650, 1275]) expect(pixel(x, 50)).toEqual(RED);
  });

  test('a box that is scrolled down shows the same part as on screen', async () => {
    const pdf = await readPdf((await capturer.capture(`${site.url}/sidebar`, { type: 'pdf' })).buffer);
    const items = (await pdf.text(1)).split(' ');
    expect([items[0], items.at(-1)]).toEqual(['item41', 'item60']); // 20 items of 40px fit in the 800px high window.
  });

  test.runIf(process.platform === 'darwin')('macOS draws shadows, masks and gradients as on screen', async () => {
    const { buffer } = await capturer.capture(`${site.url}/effects`, { type: 'pdf' });
    const pixel = drawOnMac(buffer, 1810); // 1280 pixels wide
    const near = (x: number, y: number, colour: number[]): void => {
      const actual = pixel(x, y);
      const off = Math.max(...colour.map((value, i) => Math.abs(value - actual[i]!)));
      expect(off, `${x},${y} is ${actual}`).toBeLessThanOrEqual(40);
    };
    near(400, 700, BLUE);
    near(400, 806, [140, 140, 140, 255]); // The shadow is half as dark at the edge of the box, and fades out.
    near(400, 855, [255, 255, 255, 255]);
    near(850, 650, RED);
    near(850, 750, BLUE);
    near(950, 650, [255, 255, 255, 255]);
    near(950, 750, [255, 255, 255, 255]);
  });

  test('lays the page out at the viewport width and fits it to the paper', async () => {
    const pdf = await readPdf((await capturer.capture(`${site.url}/responsive`, { type: 'pdf' })).buffer);
    expect(await pdf.text(1)).toBe('desktop');
    const pixel = await pdf.draw(1, 1280);
    expect(pixel(635, 50)).toEqual(BLUE);
    expect(pixel(645, 50)).not.toEqual(BLUE);
    const phone = await capturer.capture(`${site.url}/responsive`, { type: 'pdf', viewport: { width: 400, height: 800 } });
    expect(await (await readPdf(phone.buffer)).text(1)).toBe('phone');
  });
});

describe.concurrent('pdf paper', () => {
  // Sizes in CSS pixels are 96 per inch, so A4 (210 x 297 mm) is 794x1123.
  test.each([
    [{}, [210, 297], { width: 794, height: 1123 }],
    [{ landscape: true }, [297, 210], { width: 1123, height: 794 }],
    [{ format: 'Letter' }, [216, 279], { width: 816, height: 1056 }],
  ] as const)('%o has the right size', async (options, paper, size) => {
    const shot = await capturer.capture(`${site.url}/red`, { type: 'pdf', ...options });
    expect(shot).toMatchObject(size);
    const actual = await (await readPdf(shot.buffer)).paper(1);
    for (const i of [0, 1] as const) expect(Math.abs(actual[i] - paper[i])).toBeLessThanOrEqual(1);
  });

  test('reports how many pages it has', async () => {
    const shot = await capturer.capture(`${site.url}/long`, { type: 'pdf', viewport: { width: 794, height: 800 } });
    expect(shot.pages).toBe(3); // 3000 / 1123 = 2.7
    expect((await readPdf(shot.buffer)).pages).toBe(3);
    expect((await capturer.capture(`${site.url}/red`)).pages).toBeUndefined();
  });

  test('margins leave a blank edge on every page and keep the layout', async () => {
    const { buffer } = await capturer.capture(`${site.url}/responsive`, { type: 'pdf', margin: { left: '1in', top: 96, right: '2.54cm' } });
    const pdf = await readPdf(buffer);
    expect(await pdf.text(1)).toBe('desktop');
    const pixel = await pdf.draw(1, 794);
    expect(pixel(90, 110)).not.toEqual(BLUE);
    expect(pixel(105, 90)).not.toEqual(BLUE);
    expect(pixel(105, 110)).toEqual(BLUE);
    expect(pixel(390, 110)).toEqual(BLUE); // The box is half of the page, so it ends at the middle of the paper.
    expect(pixel(405, 110)).not.toEqual(BLUE);
  });

  test('one margin applies to all sides', async () => {
    const { buffer } = await capturer.capture(`${site.url}/print-styles`, { type: 'pdf', margin: '25.4mm' });
    const pixel = await (await readPdf(buffer)).draw(1, 794);
    for (const [x, y] of [[90, 500], [704, 500], [400, 90], [400, 1033]] as const) expect(pixel(x, y)).not.toEqual(GREEN);
    for (const [x, y] of [[102, 102], [692, 102]] as const) expect(pixel(x, y)).toEqual(GREEN);
  });
});
