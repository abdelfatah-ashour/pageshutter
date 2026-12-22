import { afterAll, beforeAll, expect, test } from 'vitest';
import { capture, createCapturer } from '../src/index.ts';
import { GREEN, readPng, startFixture, type Fixture } from './helpers.ts';

const sandbox = !process.env.NO_SANDBOX;
let site: Fixture;
beforeAll(async () => void (site = await startFixture()));
afterAll(() => site?.close());

test('100 captures leave no contexts open and respect the concurrency limit', async () => {
  const capturer = await createCapturer({ sandbox, concurrency: 4 });
  const browser = await capturer.start();
  let most = 0;
  const watch = setInterval(() => (most = Math.max(most, browser.contexts().length)), 5);
  const small = { viewport: { width: 100, height: 100 } };
  // Every tenth capture fails, because failures must clean up too.
  const results = await Promise.allSettled(Array.from({ length: 100 }, (_, i) =>
    capturer.capture(`${site.url}/red`, i % 10 ? small : { ...small, selector: '#nope', timeout: 200 })));
  clearInterval(watch);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(90);
  expect(most).toBeGreaterThan(1);
  expect(most).toBeLessThanOrEqual(4);
  expect(browser.contexts()).toHaveLength(0);
  await capturer.close();
  expect(browser.isConnected()).toBe(false);
}, 180_000); // Takes about 10 seconds with Chrome on a fast machine, and much longer on a busy or slow one.

test('animations are captured at their end even when the browser is busy', async () => {
  await using capturer = await createCapturer({ sandbox, concurrency: 8 });
  const shots = await Promise.all(Array.from({ length: 80 }, () =>
    capturer.capture(`${site.url}/animated`, { viewport: { width: 100, height: 100 } })));
  expect(shots.filter(({ buffer }) => String(readPng(buffer)(50, 50)) !== String(GREEN))).toHaveLength(0);
}, 180_000);

test('close waits for captures already asked for, then refuses new ones', async () => {
  const capturer = await createCapturer({ sandbox, concurrency: 1 });
  const jobs = [capturer.capture(`${site.url}/red`), capturer.capture(`${site.url}/red`)];
  const closing = capturer.close();
  await expect(capturer.capture(`${site.url}/red`)).rejects.toThrow('closed');
  expect(await Promise.all(jobs)).toHaveLength(2);
  await closing;
});

test('starts a new browser after the old one dies', async () => {
  await using capturer = await createCapturer({ sandbox });
  await (await capturer.start()).close();
  expect((await capturer.capture(`${site.url}/red`)).width).toBe(1280);
});

test('one-off capture', async () => {
  expect((await capture(`${site.url}/red`, { sandbox })).width).toBe(1280);
});

test('a missing browser is reported', async () => {
  await expect(capture(site.url, { executablePath: '/nope/chrome' })).rejects.toMatchObject({ code: 'BROWSER_NOT_FOUND' });
  await expect(createCapturer({ executablePath: '/nope/chrome' })).rejects.toMatchObject({ code: 'BROWSER_NOT_FOUND' });
});
