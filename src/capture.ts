import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Browser, BrowserContext, Page, Response } from 'playwright-core';
import {
  BlockedUrlError, CaptureError, CaptureTimeoutError, ImageTooLargeError, NavigationError,
} from './errors.ts';
import { imageSize } from './image.ts';
import type { ImageType, ResolvedCapture } from './options.ts';
import { addStyles, drawFinalFrame, scrollThrough, waitForAssets, waitForCondition } from './ready.ts';
import { applyRequestRules, isPrivateHost } from './security.ts';

export interface CaptureResult {
  buffer: Buffer;
  type: ImageType;
  /** Image size in pixels: the captured area multiplied by `scale`. */
  width: number;
  height: number;
  /** HTTP status of the page. Error pages are captured too, so check this. Undefined for HTML input. */
  status?: number;
  /** Address after redirects. Undefined for HTML input. */
  url?: string;
}

/**
 * Longest image side Chromium captures correctly. Past 16384 pixels it repeats the start of the
 * page without any error. WebP itself stops at 16383.
 */
const maxSide = (type: ImageType): number => (type === 'webp' ? 16383 : 16384);

export async function runCapture(
  browser: Browser, options: ResolvedCapture, blockPrivateNetwork: boolean,
): Promise<CaptureResult> {
  let step = 'opening a page';
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new CaptureTimeoutError(step, options.timeout)), options.timeout);
  });
  // The timer above is the only timeout, so Playwright's own are off.
  const opening = browser.newContext({
    viewport: options.viewport,
    deviceScaleFactor: options.scale,
    colorScheme: options.colorScheme,
    serviceWorkers: 'block',
    acceptDownloads: false,
  });
  const work = opening.then((context) =>
    captureInContext(context, options, blockPrivateNetwork, (next) => (step = next)));
  work.catch(() => {}); // It may fail after the timeout has already been reported.
  try {
    const result = await Promise.race([work, timedOut]);
    if (options.path) {
      await mkdir(dirname(options.path), { recursive: true });
      await writeFile(options.path, result.buffer);
    }
    return result;
  } catch (error) {
    if (error instanceof CaptureError || !isPlaywrightError(error)) throw error;
    throw new CaptureError('CAPTURE_FAILED', `Failed while ${step}: ${firstLine(error)}`, { cause: error });
  } finally {
    clearTimeout(timer);
    await opening.then((context) => context.close()).catch(() => {});
  }
}

async function captureInContext(
  context: BrowserContext, options: ResolvedCapture, blockPrivateNetwork: boolean, setStep: (step: string) => void,
): Promise<CaptureResult> {
  const { target, type, waitUntil, fullPage, clip, selector } = options;
  context.setDefaultTimeout(0);
  const url = 'url' in target ? target.url : undefined;
  if (options.cookies?.length) {
    await context.addCookies(options.cookies.map((c) => ({ ...c, domain: c.domain ?? url!.hostname, path: c.path ?? '/' })));
  }
  const rules = await applyRequestRules(context, options);
  const page = await context.newPage();

  const steps = async (): Promise<CaptureResult> => {
    setStep('loading the page');
    const response = 'html' in target
      ? await page.setContent(target.html, { waitUntil }).then(() => null)
      : await navigate(page, target.url, waitUntil, blockPrivateNetwork);

    setStep('adding styles');
    await addStyles(page, options);

    if (options.waitFor !== undefined) {
      setStep(typeof options.waitFor === 'string' ? `waiting for "${options.waitFor}"` : 'waiting for `waitFor`');
      await waitForCondition(page, options.waitFor);
    }
    if (selector) {
      setStep(`waiting for "${selector}"`);
      await page.locator(selector).first().waitFor({ state: 'visible' });
      await page.locator(selector).first().scrollIntoViewIfNeeded();
    }
    if (fullPage || clip) {
      setStep('scrolling through the page');
      await scrollThrough(page, maxSide(type) / options.scale);
    }
    if (waitUntil !== 'domcontentloaded') {
      setStep('waiting for images and fonts');
      await waitForAssets(page, options);
    }

    setStep('taking the screenshot');
    await assertSize(page, options);
    await drawFinalFrame(page);
    const shot = {
      type, quality: options.quality, omitBackground: options.omitBackground, animations: 'disabled',
    } as const;
    const buffer = selector
      ? await page.locator(selector).first().screenshot(shot)
      // `clip` is measured from the top of the page, which Playwright only does together with fullPage.
      : await page.screenshot({ ...shot, fullPage: Boolean(fullPage || clip), clip });
    await rules.settle();
    return {
      buffer, type, ...imageSize(buffer, type),
      ...(response && { status: response.status(), url: page.url() }),
    };
  };
  return Promise.race([steps(), rules.violated]);
}

async function navigate(
  page: Page, url: URL, waitUntil: ResolvedCapture['waitUntil'], blockPrivateNetwork: boolean,
): Promise<Response | null> {
  let last = url.href;
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) last = request.url();
  });
  try {
    return await page.goto(url.href, { waitUntil });
  } catch (error) {
    if (blockPrivateNetwork && (await isPrivateHost(new URL(last).hostname))) {
      throw new BlockedUrlError(last, 'it is on a private network');
    }
    throw new NavigationError(`Could not load ${url.href}: ${firstLine(error)}`, { cause: error });
  }
}

async function assertSize(page: Page, { selector, fullPage, clip, viewport, scale, type }: ResolvedCapture): Promise<void> {
  let size: { width: number; height: number } = viewport;
  if (selector) size = (await page.locator(selector).first().boundingBox()) ?? viewport;
  else if (clip) size = clip;
  else if (fullPage) {
    size = await page.evaluate(() => ({
      width: Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth ?? 0),
      height: Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0),
    }));
  }
  const width = Math.ceil(size.width * scale);
  const height = Math.ceil(size.height * scale);
  const limit = maxSide(type);
  if (width > limit || height > limit) throw new ImageTooLargeError(width, height, limit);
}

const isPlaywrightError = (error: unknown): boolean =>
  error instanceof Error && /^(page|locator|browser|browserContext|context|frame|route)\.\w+: /i.test(error.message);

const firstLine = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).split('\n')[0]!.replace(/^\w+\.\w+: /, '');
