import type { Page } from 'playwright-core';
import type { PaperFormat, ResolvedCapture } from './options.ts';
import { fixEffectsForMac } from './pdf-effects.ts';

/** Portrait paper sizes in inches, as Playwright defines them. */
export const PAPER: Record<PaperFormat, readonly [width: number, height: number]> = {
  Letter: [8.5, 11], Legal: [8.5, 14], Tabloid: [11, 17], Ledger: [17, 11],
  A0: [33.1, 46.8], A1: [23.4, 33.1], A2: [16.54, 23.4], A3: [11.7, 16.54], A4: [8.27, 11.7], A5: [5.83, 8.27], A6: [4.13, 5.83],
};

/** Paper size in CSS pixels, and the part of it inside the margins. */
export function paperSize({ format, landscape, margin }: Pick<ResolvedCapture, 'format' | 'landscape' | 'margin'>): {
  width: number; height: number; contentWidth: number; contentHeight: number;
} {
  const sides = PAPER[format].map((inches) => inches * 96) as [number, number];
  const [width, height] = landscape ? [sides[1], sides[0]] : sides;
  return { width, height, contentWidth: width - margin.left - margin.right, contentHeight: height - margin.top - margin.bottom };
}

/** How far Chromium can shrink or enlarge a page when printing. */
export const MIN_SCALE = 0.1;
const MAX_SCALE = 2;
/** Chromium shrinks a page that is too wide for the paper, but never by more than this. What still sticks out is cut off. */
const MAX_SHRINK = 1.5;

export async function printPdf(
  page: Page, options: ResolvedCapture,
): Promise<{ buffer: Buffer; width: number; height: number; pages: number }> {
  const { format, landscape, margin, media, viewport } = options;
  const { width, height, contentWidth } = paperSize(options);
  // Chromium lays a page out at the width of the paper. Scaling it makes that the viewport width instead,
  // so the page has the same layout as on screen.
  let scale = 1;
  if (media === 'screen') {
    await keepScreenLayout(page);
    const layoutWidth = Math.max(viewport.width, await scrollableWidth(page) / MAX_SHRINK);
    scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, contentWidth / layoutWidth));
  }
  const buffer = fixEffectsForMac(await page.pdf({ format, landscape, margin, scale, printBackground: true }));
  return { buffer, width: Math.round(width), height: Math.round(height), pages: pageCount(buffer) };
}

/** How wide the page is, including what can be scrolled to, but not what the page hides. */
function scrollableWidth(page: Page): Promise<number> {
  return page.evaluate(() => {
    const { documentElement: html, body } = document;
    // The window takes the value of the body if the root has none.
    const own = getComputedStyle(html).overflowX;
    const overflow = own === 'visible' && body ? getComputedStyle(body).overflowX : own;
    return /hidden|clip/.test(overflow) ? innerWidth : html.scrollWidth;
  });
}

/**
 * Printing changes parts of the layout, even with screen styles. This fixes them in place as they are on screen.
 * Print styles are left alone, since there repeating a fixed header can be the intention.
 */
async function keepScreenLayout(page: Page): Promise<void> {
  await page.evaluate(() => {
    const set = (element: HTMLElement, styles: Record<string, string>): void => {
      for (const [name, value] of Object.entries(styles)) element.style.setProperty(name, value, 'important');
    };
    const fixed: { element: HTMLElement; before: DOMRect }[] = [];
    const scrolled: { element: HTMLElement; height: string }[] = [];
    const find = (root: Document | ShadowRoot): void => {
      for (const element of root.querySelectorAll<HTMLElement>('*')) {
        if (element.shadowRoot) find(element.shadowRoot);
        const { position, height } = getComputedStyle(element);
        if (position === 'fixed' && element.getClientRects().length > 0) fixed.push({ element, before: element.getBoundingClientRect() });
        if (element.scrollTop > 0 && element !== document.scrollingElement) scrolled.push({ element, height });
      }
    };
    find(document);

    // `100vh` is a whole sheet of paper in print. A taller box would show another part of its content.
    for (const { element, height } of scrolled) set(element, { height, 'min-height': height, 'max-height': height });

    // Fixed elements are printed on every page, on top of the text there. Keep each one where it is, so it appears once.
    for (const { element, before } of fixed) {
      if (before.right <= 0 || before.bottom <= 0 || before.left >= innerWidth || before.top >= innerHeight) {
        set(element, { display: 'none' }); // It is out of sight, and would make the page wider.
        continue;
      }
      const { width, height } = getComputedStyle(element);
      set(element, { transition: 'none', position: 'absolute', inset: '0 auto auto 0', margin: '0', width, height });
      // The new position counts from the nearest positioned parent, so measure how far off it is.
      const after = element.getBoundingClientRect();
      set(element, { left: `${before.x - after.x}px`, top: `${before.y - after.y}px` });
    }

    // Chromium shifts a scaled page to the side if its root is right-to-left. The body can be, and passes it on.
    const { documentElement: html, body } = document;
    if (body && getComputedStyle(html).direction === 'rtl') {
      set(body, { direction: getComputedStyle(body).direction });
      set(html, { direction: 'ltr' });
    }
  });
}

/** Follows the PDF's own index to its page tree. Searching for the text alone could find it in the page's content. */
function pageCount(pdf: Buffer): number {
  const number = (text: string, pattern: RegExp): number => {
    const found = pattern.exec(text)?.[1];
    if (found === undefined) throw new Error('Could not read the number of pages of the PDF.');
    return Number(found);
  };
  const end = pdf.toString('latin1', pdf.lastIndexOf('trailer'));
  const index = pdf.indexOf('0000000000 65535 f', number(end, /startxref\s+(\d+)/));
  // Every entry of the index is 20 bytes long and starts with the position of that object.
  const read = (object: number): string => {
    const at = Number(pdf.toString('latin1', index + object * 20, index + object * 20 + 10));
    return pdf.toString('latin1', at, pdf.indexOf('endobj', at));
  };
  const catalog = read(number(end, /\/Root (\d+) 0 R/));
  return number(read(number(catalog, /\/Pages (\d+) 0 R/)), /\/Count (\d+)/);
}
