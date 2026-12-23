import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createCapturer, type Capturer } from '../src/index.ts';
import { imageSize } from '../src/image.ts';
import { BLUE, GREEN, RED, readPng, startFixture, type Fixture } from './helpers.ts';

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

describe.concurrent('output', () => {
  test('captures a URL at the viewport size', async () => {
    const shot = await capturer.capture(`${site.url}/red`);
    expect(shot).toMatchObject({ type: 'png', width: 1280, height: 800, status: 200, url: `${site.url}/red` });
    expect(readPng(shot.buffer)(1000, 700)).toEqual(RED);
  });

  test.each([
    ['{ html }', { html: '<body style="background:#0f0">' }], ['an HTML string', '<body style="background:#0f0">'],
  ])('captures %s', async (_name, input) => {
    const shot = await capturer.capture(input, { viewport: { width: 200, height: 100 } });
    expect(shot).toMatchObject({ width: 200, height: 100 });
    expect(shot.status).toBeUndefined();
    expect(readPng(shot.buffer)(100, 50)).toEqual(GREEN);
  });

  test.each([
    ['jpeg', { quality: 60 }], ['webp', {}], ['webp', { quality: 50 }], ['webp', { omitBackground: true }],
  ] as const)('%s %o has the right format and size', async (type, options) => {
    const { buffer, width, height } = await capturer.capture(`${site.url}/red`, { type, ...options, viewport: { width: 321, height: 123 } });
    const magic = type === 'jpeg' ? buffer.subarray(0, 3).toString('hex') : buffer.toString('latin1', 8, 12);
    expect(magic).toBe(type === 'jpeg' ? 'ffd8ff' : 'WEBP');
    expect({ width, height }).toEqual({ width: 321, height: 123 });
    expect(imageSize(buffer, type)).toEqual({ width: 321, height: 123 });
  });

  test('writes the file and creates its folder', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pageshutter-'));
    const path = join(dir, 'new', 'shot.webp');
    const shot = await capturer.capture(`${site.url}/red`, { path });
    expect(await readFile(path)).toEqual(shot.buffer);
    await rm(dir, { recursive: true });
  });

  test('keeps transparency with omitBackground', async () => {
    const { buffer } = await capturer.capture({ html: '<p>x' }, { omitBackground: true });
    expect(readPng(buffer)(1000, 700)[3]).toBe(0);
  });

  test('captures error pages and reports their status', async () => {
    expect((await capturer.capture(`${site.url}/missing`)).status).toBe(404);
  });
});

describe.concurrent('area', () => {
  test('scale multiplies the output size', async () => {
    expect(await capturer.capture(`${site.url}/red`, { scale: 2 })).toMatchObject({ width: 2560, height: 1600 });
  });

  test('selector captures one element, even below the fold', async () => {
    const shot = await capturer.capture(`${site.url}/box`, { selector: '#box' });
    expect(shot).toMatchObject({ width: 120, height: 80 });
    expect(readPng(shot.buffer)(60, 40)).toEqual(BLUE);
  });

  test('clip is measured from the top of the page', async () => {
    const shot = await capturer.capture(`${site.url}/box`, { clip: { x: 50, y: 900, width: 120, height: 80 } });
    expect(shot).toMatchObject({ width: 120, height: 80 });
    expect(readPng(shot.buffer)(0, 0)).toEqual(BLUE);
    expect(readPng(shot.buffer)(119, 79)).toEqual(BLUE);
  });

  test('the tallest allowed page has no repeated parts', async () => {
    const shot = await capturer.capture(`${site.url}/tall?h=16350`, { fullPage: true, viewport: { width: 200, height: 800 } });
    expect(shot.height).toBe(16350);
    const pixel = readPng(shot.buffer);
    for (let band = 0; band < 327; band++) expect(pixel(10, band * 50 + 25)).toEqual([band % 256, (band >> 8) * 60, 200, 255]);
  });

  test.each([[{ scale: 1 }, 16400], [{ scale: 2 }, 8200], [{ type: 'webp' }, 16400]] as const)('refuses larger pages: %o', async (options, h) => {
    await expect(capturer.capture(`${site.url}/tall?h=${h}`, { fullPage: true, ...options })).rejects.toMatchObject({ code: 'IMAGE_TOO_LARGE' });
  });

  test('clip reaches past the limit on a very tall page', async () => {
    const shot = await capturer.capture(`${site.url}/tall?h=20000`, { clip: { x: 0, y: 18000, width: 100, height: 100 } });
    const band = 18000 / 50;
    expect(readPng(shot.buffer)(10, 25)).toEqual([band % 256, (band >> 8) * 60, 200, 255]);
  });
});

describe.concurrent('readiness', () => {
  test('full page waits for lazy images and ignores hidden ones', async () => {
    const { buffer } = await capturer.capture(`${site.url}/lazy`, { fullPage: true });
    expect(readPng(buffer)(50, 6050)).toEqual(GREEN);
  });

  test('full page triggers content that loads on scroll', async () => {
    const { buffer } = await capturer.capture(`${site.url}/scroll-loader`, { fullPage: true });
    expect(readPng(buffer)(50, 3050)).toEqual(GREEN);
  });

  test('a page that never goes idle is captured', async () => {
    const { buffer } = await capturer.capture(`${site.url}/never-idle`);
    expect(readPng(buffer)(50, 50)).toEqual(GREEN);
  });

  test.each([['selector', '#done'], ['time', 1000], ['function', () => document.querySelector('#done')]] as const)('waitFor a %s', async (_kind, waitFor) => {
    const { buffer } = await capturer.capture(`${site.url}/late-content`, { waitFor });
    expect(readPng(buffer)(600, 400)).toEqual(GREEN);
  });

  test('timeout names the step it stopped in', async () => {
    // Long enough that a busy machine still reaches the step that hangs.
    const timeout = process.env.CI ? 15_000 : 4000;
    await Promise.all([
      expect(capturer.capture(`${site.url}/hangs`, { timeout })).rejects.toMatchObject({ code: 'TIMEOUT', step: 'loading the page' }),
      expect(capturer.capture(`${site.url}/red`, { timeout, waitFor: '#nope' })).rejects.toThrow('waiting for "#nope"'),
    ]);
  });

  test('domcontentloaded does not wait for images', async () => {
    await capturer.capture(`${site.url}/hangs`, { waitUntil: 'domcontentloaded', timeout: 20_000 });
  });

  test('an animation is captured at its end', async () => {
    const { buffer } = await capturer.capture(`${site.url}/animated`);
    expect(readPng(buffer)(50, 50)).toEqual(GREEN);
  });

  test('a frame that is out of sight does not hold up the capture', async () => {
    const { buffer } = await capturer.capture(`${site.url}/frame-below`, { timeout: 15_000 });
    expect(readPng(buffer)(50, 50)).toEqual(GREEN);
  });

  test('an unreachable site is a navigation error', async () => {
    await expect(capturer.capture('http://127.0.0.1:1/')).rejects.toMatchObject({ code: 'NAVIGATION_FAILED' });
  });
});

describe.concurrent('page', () => {
  test('hide and css', async () => {
    const hidden = await capturer.capture(`${site.url}/banner`, { hide: '.cookie' });
    expect(readPng(hidden.buffer)(50, 50)).toEqual(GREEN);
    await expect(capturer.capture(`${site.url}/banner`, { hide: '>>' })).rejects.toMatchObject({ code: 'INVALID_OPTIONS' });
  });

  test('css works on a page whose CSP forbids styles', async () => {
    const { buffer } = await capturer.capture(`${site.url}/csp`, { css: 'body{background:#0f0}' });
    expect(readPng(buffer)(600, 600)).toEqual(GREEN);
  });

  test('colorScheme', async () => {
    const { buffer } = await capturer.capture(`${site.url}/scheme`, { colorScheme: 'dark' });
    expect(readPng(buffer)(50, 50)).toEqual([0, 0, 0, 255]);
  });

  test('cookies reach the page and do not leak into the next capture', async () => {
    const { buffer } = await capturer.capture(`${site.url}/echo-cookie`, { cookies: [{ name: 'a', value: 'b' }] });
    expect(readPng(buffer)(600, 600)).toEqual(GREEN);
    const next = await capturer.capture(`${site.url}/echo-cookie`);
    expect(readPng(next.buffer)(600, 600)).not.toEqual(GREEN);
  });

  test('headers only go to the captured origin', async () => {
    const own = await startFixture(); // Other tests running now would add requests to the shared one.
    await capturer.capture(`${own.url}/third-party`, { headers: { Authorization: 'secret' } });
    own.close();
    const seen = own.requests.filter((r) => r.url !== '/favicon.ico').map((r) => [r.headers.host!.split(':')[0], r.headers.authorization]);
    expect(seen).toContainEqual(['127.0.0.1', 'secret']);
    expect(seen).toContainEqual(['localhost', undefined]);
    expect(seen).not.toContainEqual(['localhost', 'secret']);
    expect(seen).not.toContainEqual(['127.0.0.1', undefined]);
  });
});
