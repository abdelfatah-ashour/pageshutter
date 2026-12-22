import { createRequire } from 'node:module';
import { chromium, type Browser, type LaunchOptions } from 'playwright-core';
import { runCapture, type CaptureResult } from './capture.ts';
import { BrowserNotFoundError, CaptureError } from './errors.ts';
import {
  resolveCapture, resolveConcurrency,
  type BrowserOptions, type CaptureInput, type CaptureOptions, type CapturerOptions, type ResolvedCapture,
} from './options.ts';
import { startPublicOnlyProxy, type PublicOnlyProxy } from './security.ts';

const NOT_INSTALLED = /executable doesn't exist|is not found at|is not supported on/i;

async function launch(options: BrowserOptions, proxy?: PublicOnlyProxy): Promise<Browser> {
  const { executablePath, sandbox = true } = options;
  const base: LaunchOptions = {
    chromiumSandbox: sandbox,
    ...(proxy && { proxy: { server: proxy.server } }),
  };
  // Playwright's own Chromium first, because its version is the one Playwright is tested with.
  const candidates: LaunchOptions[] = executablePath ? [{ executablePath }] : [{}, { channel: 'chrome' }];
  let missing: unknown;
  for (const candidate of candidates) {
    try {
      return await chromium.launch({ ...base, ...candidate });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (NOT_INSTALLED.test(message)) {
        missing = error;
        continue;
      }
      const hint = sandbox && process.platform === 'linux'
        ? ' If this machine or container cannot run Chromium\'s sandbox, pass `sandbox: false` (CLI: --no-sandbox).'
        : '';
      throw new CaptureError('BROWSER_LAUNCH_FAILED', `The browser did not start.${hint}\n${message}`, { cause: error });
    }
  }
  if (executablePath) throw new BrowserNotFoundError(`No browser at ${executablePath}.`, { cause: missing });
  const { version } = createRequire(import.meta.url)('playwright-core/package.json') as { version: string };
  throw new BrowserNotFoundError(
    `No browser found. Install Google Chrome, or run:\n\n  npx playwright-core@${version} install --only-shell chromium\n`,
    { cause: missing },
  );
}

/** One browser shared by many captures. Create it with `createCapturer()`. */
export class Capturer {
  readonly #options: BrowserOptions;
  readonly #concurrency: number;
  #browser: Promise<Browser> | undefined;
  #proxy: Promise<PublicOnlyProxy> | undefined;
  #running = 0;
  readonly #queue: (() => void)[] = [];
  readonly #active = new Set<Promise<unknown>>();
  #closing: Promise<void> | undefined;

  /** @internal */
  constructor(options: CapturerOptions = {}) {
    this.#concurrency = resolveConcurrency(options.concurrency);
    this.#options = options;
  }

  /** @internal Starts the browser, or starts a new one if the last one crashed. */
  async start(): Promise<Browser> {
    this.#browser ??= (async () => {
      const proxy = this.#options.blockPrivateNetwork ? await (this.#proxy ??= startPublicOnlyProxy()) : undefined;
      const browser = await launch(this.#options, proxy);
      browser.once('disconnected', () => (this.#browser = undefined));
      return browser;
    })().catch((error) => {
      this.#browser = undefined;
      throw error;
    });
    return this.#browser;
  }

  /** Captures a URL or HTML. Waits for a free slot when `concurrency` captures are already running. */
  async capture(input: CaptureInput, options?: CaptureOptions): Promise<CaptureResult> {
    const resolved = resolveCapture(input, options);
    if (this.#closing) throw new CaptureError('CAPTURE_FAILED', 'This capturer is closed.');
    const job = this.#run(resolved);
    this.#active.add(job);
    try {
      return await job;
    } finally {
      this.#active.delete(job);
    }
  }

  async #run(options: ResolvedCapture): Promise<CaptureResult> {
    if (this.#running >= this.#concurrency) await new Promise<void>((resolve) => this.#queue.push(resolve));
    else this.#running++;
    try {
      return await runCapture(await this.start(), options, this.#options.blockPrivateNetwork ?? false);
    } finally {
      // Hand the slot straight to the next in line, so a new caller cannot take it in between.
      const next = this.#queue.shift();
      if (next) next();
      else this.#running--;
    }
  }

  /** Lets captures already asked for finish, then closes the browser. */
  close(): Promise<void> {
    return (this.#closing ??= (async () => {
      await Promise.allSettled(this.#active);
      const browser = await this.#browser?.catch(() => undefined);
      await browser?.close();
      await (await this.#proxy?.catch(() => undefined))?.close();
    })());
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }
}

/** Starts a browser to reuse for many captures. Call `close()` when done. */
export async function createCapturer(options?: CapturerOptions): Promise<Capturer> {
  const capturer = new Capturer(options);
  try {
    await capturer.start();
  } catch (error) {
    await capturer.close();
    throw error;
  }
  return capturer;
}

/** Captures one image, starting and closing a browser for it. */
export async function capture(input: CaptureInput, options: CaptureOptions & BrowserOptions = {}): Promise<CaptureResult> {
  resolveCapture(input, options); // Report bad options before paying for a browser start.
  const capturer = new Capturer({ ...options, concurrency: 1 });
  try {
    return await capturer.capture(input, options);
  } finally {
    await capturer.close();
  }
}
