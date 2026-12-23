import { extname } from 'node:path';
import { InvalidOptionsError } from './errors.ts';
import { MIN_SCALE, PAPER, paperSize } from './pdf.ts';

export type ImageType = 'png' | 'jpeg' | 'webp';
export type CaptureType = ImageType | 'pdf';
export type PaperFormat = 'Letter' | 'Legal' | 'Tabloid' | 'Ledger' | 'A0' | 'A1' | 'A2' | 'A3' | 'A4' | 'A5' | 'A6';
/** CSS pixels, or a number with the unit `px`, `in`, `cm` or `mm`. */
export type Length = number | string;

/**
 * A URL, or HTML to render directly. A plain string is HTML if it starts with `<`, ignoring leading
 * whitespace, and a URL otherwise. `{ url }` and `{ html }` say which it is.
 */
export type CaptureInput = string | URL | { url: string | URL } | { html: string };

export interface Clip {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CaptureCookie {
  name: string;
  value: string;
  /** Defaults to the captured URL's host. Required when capturing HTML. */
  domain?: string;
  /** Defaults to `/`. */
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
}

export interface CaptureOptions {
  /** Output format. Defaults to the extension of `path`, or `png`. */
  type?: CaptureType;
  /** 0-100, for `jpeg` (default 80) and `webp` (default 100, lossless). */
  quality?: number;
  /** Also write the result to this file. Missing folders are created. */
  path?: string;
  /** Keep transparent backgrounds transparent. Not available for `jpeg`. */
  omitBackground?: boolean;

  /** Paper size, for `pdf`. Default `A4`. */
  format?: PaperFormat;
  /** Turn the paper on its side, for `pdf`. */
  landscape?: boolean;
  /** Blank edge of every page, for `pdf`: one length for all sides, or one per side. Default 0. */
  margin?: Length | { top?: Length; right?: Length; bottom?: Length; left?: Length };

  /**
   * Styles to use, for `pdf`. With `screen`, the default, the page is laid out as in an image and shrunk to fit the
   * paper. With `print` it gets its print styles and is laid out at the width of the paper.
   */
  media?: 'screen' | 'print';

  /** Browser window size in CSS pixels. Default 1280x800. */
  viewport?: { width: number; height: number };
  /** Output pixels per CSS pixel. Default 1. */
  scale?: number;
  /** Capture the whole scrollable page. */
  fullPage?: boolean;
  /** Capture only the first element matching this CSS selector. */
  selector?: string;
  /** Capture only this area, in CSS pixels from the top left of the page. */
  clip?: Clip;

  /**
   * Page event to wait for. Default `load`. With `load` and `networkidle`, fonts and images are
   * waited for too; with `domcontentloaded` they are not.
   */
  waitUntil?: 'load' | 'domcontentloaded' | 'networkidle';
  /** Also wait for a visible selector, a number of milliseconds, or a function that returns truthy in the page. */
  waitFor?: string | number | (() => unknown);
  /** Limit for the whole capture in milliseconds. Default 30000. */
  timeout?: number;

  colorScheme?: 'light' | 'dark';
  /** Extra request headers. Only sent to the captured URL's own origin, and anywhere those requests redirect. */
  headers?: Record<string, string>;
  cookies?: CaptureCookie[];
  /** CSS to add to the page. */
  css?: string;
  /** CSS selectors to remove from the layout, such as cookie banners. */
  hide?: string | string[];

  /**
   * Decide whether the page may request a URL. Called for every http(s) and ws(s) request.
   * Refused requests are never sent, except redirect targets, which fail the whole capture instead.
   */
  allowUrl?: (url: URL) => boolean | Promise<boolean>;
}

export interface BrowserOptions {
  /** Chromium-based browser to use. By default Playwright's Chromium, then installed Chrome. */
  executablePath?: string;
  /** Run Chromium's sandbox. Default true. Some containers can only run with it off. */
  sandbox?: boolean;
  /** Refuse connections to private, loopback and link-local addresses. Turn this on for untrusted URLs. */
  blockPrivateNetwork?: boolean;
}

export interface CapturerOptions extends BrowserOptions {
  /** How many captures may run at once. Default 4. */
  concurrency?: number;
}

export interface ResolvedCapture extends CaptureOptions {
  target: { url: URL } | { html: string };
  type: CaptureType;
  format: PaperFormat;
  landscape: boolean;
  media: 'screen' | 'print';
  /** In CSS pixels. */
  margin: { top: number; right: number; bottom: number; left: number };
  viewport: { width: number; height: number };
  scale: number;
  waitUntil: 'load' | 'domcontentloaded' | 'networkidle';
  timeout: number;
  hide: string[];
}

const EXTENSIONS: Record<string, CaptureType> = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp', '.pdf': 'pdf' };

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new InvalidOptionsError(message);
}

const isPositive = (n: unknown): boolean => typeof n === 'number' && Number.isFinite(n) && n > 0;
const isPositiveInt = (n: unknown): boolean => isPositive(n) && Number.isInteger(n);

function resolveTarget(input: CaptureInput): ResolvedCapture['target'] {
  // No valid URL starts with `<`, so this never mistakes one for HTML.
  if (typeof input === 'string' && input.trimStart().startsWith('<')) return { html: input };
  if (typeof input === 'object' && input !== null && 'html' in input) {
    check(typeof input.html === 'string', '`html` must be a string.');
    return { html: input.html };
  }
  const raw = typeof input === 'object' && input !== null && 'url' in input ? input.url : input;
  check(typeof raw === 'string' || raw instanceof URL, 'Pass a URL, an HTML string or { html }.');
  const url = URL.parse(String(raw));
  check(url, `Not a valid URL: ${String(raw)}${typeof input === 'string' ? '. To capture HTML that does not start with "<", pass { html }.' : ''}`);
  check(
    url.protocol === 'http:' || url.protocol === 'https:',
    `Only http and https URLs can be captured, not ${url.protocol}`,
  );
  return { url };
}

function resolveType({ type, path }: CaptureOptions): CaptureType {
  if (type !== undefined) {
    check(['png', 'jpeg', 'webp', 'pdf'].includes(type), '`type` must be png, jpeg, webp or pdf.');
    return type;
  }
  if (path === undefined) return 'png';
  const inferred = EXTENSIONS[extname(path).toLowerCase()];
  check(inferred, `Cannot tell the type from "${path}". Use .png, .jpg, .jpeg, .webp or .pdf, or set \`type\`.`);
  return inferred;
}

const PIXELS_PER_UNIT: Record<string, number> = { '': 1, px: 1, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 };

function resolveMargin(margin: CaptureOptions['margin'] = 0): ResolvedCapture['margin'] {
  const pixels = (length: Length = 0): number => {
    const [, amount, unit] = /^(\d+(?:\.\d+)?|\.\d+)(px|in|cm|mm|)$/.exec(String(length).trim()) ?? [];
    check(amount !== undefined, `\`margin\` must be 0 or more pixels, or a length such as "1cm", "10mm" or "0.5in", not "${String(length)}".`);
    return Number(amount) * PIXELS_PER_UNIT[unit!]!;
  };
  const sides = typeof margin === 'object' && margin !== null ? margin : { top: margin, right: margin, bottom: margin, left: margin };
  return { top: pixels(sides.top), right: pixels(sides.right), bottom: pixels(sides.bottom), left: pixels(sides.left) };
}

export function resolveCapture(input: CaptureInput, options: CaptureOptions = {}): ResolvedCapture {
  const target = resolveTarget(input);
  const type = resolveType(options);
  const {
    quality, omitBackground, viewport = { width: 1280, height: 800 }, scale = 1, fullPage, selector, clip,
    waitUntil = 'load', waitFor, timeout = 30_000, headers, cookies, hide = [], colorScheme, allowUrl, format = 'A4', landscape = false, media = 'screen',
  } = options;

  if (quality !== undefined) {
    check(type !== 'png' && type !== 'pdf', `\`quality\` does not apply to ${type}.`);
    check(Number.isInteger(quality) && quality >= 0 && quality <= 100, '`quality` must be a whole number from 0 to 100.');
  }
  check(!(omitBackground && type === 'jpeg'), '`omitBackground` does not work with jpeg, which has no transparency.');
  if (type === 'pdf') {
    check(!selector && !clip && !omitBackground, 'A pdf always has the whole page, so `selector`, `clip` and `omitBackground` do not work with it.');
    check(Object.hasOwn(PAPER, format), `\`format\` must be one of ${Object.keys(PAPER).join(', ')}.`);
    check(media === 'screen' || media === 'print', '`media` must be screen or print.');
  } else {
    check(
      options.format === undefined && !landscape && options.margin === undefined && options.media === undefined,
      '`format`, `landscape`, `margin` and `media` only apply to pdf.',
    );
  }
  check(isPositiveInt(viewport.width) && isPositiveInt(viewport.height), '`viewport` needs a positive whole width and height.');
  check(isPositive(scale), '`scale` must be a positive number.');
  check(isPositive(timeout), '`timeout` must be a positive number of milliseconds.');
  check(selector === undefined || (typeof selector === 'string' && selector !== ''), '`selector` must be a non-empty string.');
  check(!(selector && (fullPage || clip)), '`selector` cannot be combined with `fullPage` or `clip`.');
  if (clip) {
    check(
      [clip.x, clip.y].every((n) => Number.isFinite(n) && n >= 0) && isPositive(clip.width) && isPositive(clip.height),
      '`clip` needs x and y of 0 or more, and a positive width and height.',
    );
  }
  const margin = resolveMargin(options.margin);
  if (type === 'pdf') {
    const { contentWidth, contentHeight } = paperSize({ format, landscape, margin });
    check(contentWidth > 0 && contentHeight > 0, '`margin` leaves no room on the paper.');
    check(
      media === 'print' || contentWidth / viewport.width >= MIN_SCALE,
      `A ${viewport.width} pixel wide \`viewport\` cannot be shrunk enough to fit the paper. Use ${Math.floor(contentWidth / MIN_SCALE)} or less, or a larger \`format\`.`,
    );
  }
  check(['load', 'domcontentloaded', 'networkidle'].includes(waitUntil), '`waitUntil` must be load, domcontentloaded or networkidle.');
  check(
    waitFor === undefined || typeof waitFor === 'function' || (typeof waitFor === 'string' && waitFor !== '') ||
      (typeof waitFor === 'number' && Number.isFinite(waitFor) && waitFor >= 0),
    '`waitFor` must be a selector, a number of milliseconds or a function.',
  );
  check(colorScheme === undefined || colorScheme === 'light' || colorScheme === 'dark', '`colorScheme` must be light or dark.');
  check(allowUrl === undefined || typeof allowUrl === 'function', '`allowUrl` must be a function.');
  if ('html' in target) {
    check(!headers, '`headers` needs a URL to capture; HTML input has no origin to send them to.');
    check(!cookies?.some((c) => !c.domain), 'Each cookie needs a `domain` when capturing HTML.');
  }
  return {
    ...options, target, type, format, landscape, media, margin, viewport, scale, waitUntil, timeout,
    hide: typeof hide === 'string' ? [hide] : hide,
  };
}

export function resolveConcurrency(concurrency: number = 4): number {
  check(isPositiveInt(concurrency), '`concurrency` must be a positive whole number.');
  return concurrency;
}
