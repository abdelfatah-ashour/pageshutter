import type { Page } from 'playwright-core';
import type { PaperFormat, ResolvedCapture } from './options.ts';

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

export async function printPdf(
  page: Page, options: ResolvedCapture,
): Promise<{ buffer: Buffer; width: number; height: number; pages: number }> {
  const { format, landscape, margin, media, viewport } = options;
  const { width, height, contentWidth } = paperSize(options);
  // Chromium lays a page out at the width of the paper. Scaling it makes that the viewport width instead,
  // so the page has the same layout as on screen.
  const scale = media === 'print' ? 1 : Math.min(MAX_SCALE, contentWidth / viewport.width);
  if (media === 'screen') await pinFixedElements(page);
  const buffer = await page.pdf({ format, landscape, margin, scale, printBackground: true });
  return { buffer, width: Math.round(width), height: Math.round(height), pages: pageCount(buffer) };
}

/**
 * Chromium prints `position: fixed` elements on every page, on top of the text there. This keeps each one where it is
 * on screen, so it appears once. Print styles are left alone, since repeating a header can be their intention.
 */
async function pinFixedElements(page: Page): Promise<void> {
  await page.evaluate(() => {
    const fixed: { element: HTMLElement; before: DOMRect }[] = [];
    const find = (root: Document | ShadowRoot): void => {
      for (const element of root.querySelectorAll<HTMLElement>('*')) {
        if (element.shadowRoot) find(element.shadowRoot);
        if (getComputedStyle(element).position === 'fixed' && element.getClientRects().length > 0) {
          fixed.push({ element, before: element.getBoundingClientRect() });
        }
      }
    };
    find(document);
    for (const { element, before } of fixed) {
      const set = (styles: Record<string, string>): void => {
        for (const [name, value] of Object.entries(styles)) element.style.setProperty(name, value, 'important');
      };
      const { width, height } = getComputedStyle(element);
      set({ transition: 'none', position: 'absolute', inset: '0 auto auto 0', margin: '0', width, height });
      // The new position counts from the nearest positioned parent, so measure how far off it is.
      const after = element.getBoundingClientRect();
      set({ left: `${before.x - after.x}px`, top: `${before.y - after.y}px` });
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
