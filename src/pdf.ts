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
  const { width, height, contentWidth, contentHeight } = paperSize(options);
  // Chromium lays a page out at the width of the paper. Scaling it makes that the viewport width instead,
  // so the page has the same layout as on screen.
  let scale = 1;
  if (media === 'screen') {
    await keepScreenLayout(page);
    await keepHiddenPartsInside(page, contentHeight * (viewport.width / contentWidth));
    const layoutWidth = Math.max(viewport.width, await scrollableWidth(page) / MAX_SHRINK);
    scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, contentWidth / layoutWidth));
  }
  const buffer = fixEffectsForMac(await page.pdf({ format, landscape, margin, scale, printBackground: true }));
  return { buffer, width: Math.round(width), height: Math.round(height), pages: pageCount(buffer) };
}

/**
 * Chromium shrinks a page until everything on it fits the paper. For elements with an absolute position it gets this
 * wrong: it counts them even where a box hides them, such as the later slides of a carousel, and without the transforms
 * of the elements around them, such as those that centre something. It does not look into a box that cannot be split
 * over pages, so this makes boxes around such elements like that. They have to fit on a page, which is `maxHeight` high.
 */
async function keepHiddenPartsInside(page: Page, maxHeight: number): Promise<void> {
  await page.evaluate((maxHeight) => {
    const { body } = document;
    const edge = innerWidth + 1;
    const contains = (style: CSSStyleDeclaration): boolean => style.position !== 'static' || style.containerType !== 'normal'
      || [style.transform, style.translate, style.scale, style.rotate, style.filter, style.perspective].some((value) => value !== 'none')
      || /layout|paint|strict|content/.test(style.contain) || /transform|filter|perspective/.test(style.willChange);
    /** The element that an absolute position counts from. */
    const container = (element: Element): Element | null => {
      let parent = element.parentElement;
      while (parent && parent !== body && !contains(getComputedStyle(parent))) parent = parent.parentElement;
      return parent;
    };
    /** Distance to the left edge of the page, without any transforms. */
    const left = (element: Element | null): number => {
      if (element instanceof HTMLElement) return element.offsetLeft + (element.offsetParent ? left(element.offsetParent) + element.offsetParent.clientLeft : 0);
      return element ? left(container(element)) + (parseFloat(getComputedStyle(element).left) || 0) : 0; // An SVG image
    };

    const boxes = new Set<HTMLElement>();
    for (const element of body?.querySelectorAll('*') ?? []) {
      const style = getComputedStyle(element);
      if (style.position !== 'absolute' || element.getClientRects().length === 0) continue;
      const { right } = element.getBoundingClientRect();
      const width = element instanceof HTMLElement && style.overflowX === 'visible' ? element.scrollWidth : parseFloat(style.width);
      if (Math.max(right, left(element) + width) <= edge) continue;

      // Go up to the box that hides the element. The ones after the last absolute position can hold all of it.
      let holders: Element[] = [];
      let hidden = false;
      for (let at: Element | null = element; at && at !== body && !hidden;) {
        const { position, overflowX } = getComputedStyle(at);
        hidden = at !== element && overflowX !== 'visible' && at.getBoundingClientRect().right <= edge;
        if (hidden || position !== 'absolute') holders.push(at);
        else holders = [];
        at = position === 'absolute' ? container(at) : at.parentElement;
      }
      if (!hidden && right > edge) continue; // It really sticks out, so the page has to shrink.
      const box = holders.findLast((holder): holder is HTMLElement => holder instanceof HTMLElement
        && holder.offsetHeight <= maxHeight && !/^(inline|contents|table.*)$/.test(getComputedStyle(holder).display));
      if (box) boxes.add(box);
    }

    const sizes = [...boxes].map((box) => ({ box, width: getComputedStyle(box).width, height: getComputedStyle(box).height }));
    for (const { box, width, height } of sizes) {
      const styles = { contain: 'size', width, 'min-width': width, 'max-width': width, height, 'min-height': height, 'max-height': height };
      for (const [name, value] of Object.entries(styles)) box.style.setProperty(name, value, 'important');
    }
  }, maxHeight);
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
