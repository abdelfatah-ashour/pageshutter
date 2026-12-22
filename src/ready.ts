import type { Page } from 'playwright-core';
import { InvalidOptionsError } from './errors.ts';
import type { ResolvedCapture } from './options.ts';

/** Adds `css` and `hide` rules. Constructed stylesheets work even when the page's CSP forbids inline styles. */
export async function addStyles(page: Page, { css = '', hide }: ResolvedCapture): Promise<void> {
  if (!css && hide.length === 0) return;
  const invalid = await page.evaluate(
    ({ css, hide }) => {
      for (const selector of hide) {
        try {
          document.querySelector(selector);
        } catch {
          return selector;
        }
      }
      const sheet = new CSSStyleSheet();
      sheet.replaceSync([css, ...hide.map((s) => `${s} { display: none !important; }`)].join('\n'));
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      return null;
    },
    { css, hide },
  );
  if (invalid !== null) throw new InvalidOptionsError(`\`hide\` has an invalid selector: ${invalid}`);
}

/** Scrolls down once so scripts that load content on scroll run, then returns to the top. */
export async function scrollThrough(page: Page, maxHeight: number): Promise<void> {
  await page.evaluate(async (maxHeight) => {
    const root = document.scrollingElement ?? document.documentElement;
    // Re-read the height each time: it grows on lazy pages. The limit stops endless feeds.
    for (let y = 0; y < Math.min(root.scrollHeight, maxHeight); y += window.innerHeight) {
      window.scrollTo({ top: y, behavior: 'instant' });
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, maxHeight);
}

/** Waits for fonts and for every image that will be in the picture, whether it loads or fails. */
export async function waitForAssets(page: Page, { fullPage, clip, selector }: ResolvedCapture): Promise<void> {
  await page.evaluate(
    async ({ everything, selector }) => {
      const scope = selector ? document.querySelector(selector) : null;
      const inPicture = (img: HTMLImageElement): boolean => {
        if (everything) return true;
        if (selector) return img === scope || !!scope?.contains(img);
        const r = img.getBoundingClientRect();
        return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
      };
      // Lazy images off screen never load by themselves, so make the ones we need eager.
      for (const img of document.images) if (img.loading === 'lazy' && inPicture(img)) img.loading = 'eager';
      await Promise.all(
        [...document.images]
          .filter((img) => img.loading !== 'lazy' && !img.complete)
          .map((img) => new Promise((resolve) => {
            img.addEventListener('load', resolve, { once: true });
            img.addEventListener('error', resolve, { once: true });
          })),
      );
      await document.fonts.ready;
    },
    { everything: Boolean(fullPage || clip), selector },
  );
}

export async function waitForCondition(page: Page, waitFor: ResolvedCapture['waitFor']): Promise<void> {
  if (typeof waitFor === 'number') await page.waitForTimeout(waitFor);
  else if (typeof waitFor === 'string') await page.locator(waitFor).first().waitFor({ state: 'visible' });
  else if (waitFor) await page.waitForFunction(waitFor);
}
