import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readPng } from './helpers.ts';

const assets = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));

export interface PdfReader {
  pages: number;
  /** Paper size of a page in millimetres. */
  paper(page: number): Promise<[width: number, height: number]>;
  /** Text of a page, counted from 1, with whitespace collapsed. */
  text(page: number): Promise<string>;
  /** Addresses of the links on a page. */
  links(page: number): Promise<string[]>;
  /** Draws a page `width` pixels wide and returns a function that reads one pixel as [r, g, b, a]. */
  draw(page: number, width: number): Promise<(x: number, y: number) => number[]>;
  close(): Promise<void>;
}

/** Opens a PDF with PDF.js, which shares no code with the Chromium that wrote it. */
export async function readPdf(pdf: Buffer): Promise<PdfReader> {
  const task = getDocument({
    data: new Uint8Array(pdf),
    standardFontDataUrl: join(assets, 'standard_fonts') + sep,
    cMapUrl: join(assets, 'cmaps') + sep,
    wasmUrl: join(assets, 'wasm') + sep,
    verbosity: 0,
  });
  const document = await task.promise;
  return {
    pages: document.numPages,
    async paper(page) {
      const { width, height } = (await document.getPage(page)).getViewport({ scale: 1 });
      return [Math.round((width / 72) * 25.4), Math.round((height / 72) * 25.4)];
    },
    async text(page) {
      const { items } = await (await document.getPage(page)).getTextContent();
      return items.map((item) => ('str' in item ? item.str : '')).join(' ').replace(/\s+/g, ' ').trim();
    },
    async links(page) {
      const annotations = await (await document.getPage(page)).getAnnotations() as { url?: string }[];
      return annotations.flatMap(({ url }) => url ?? []);
    },
    async draw(number, width) {
      const page = await document.getPage(number);
      const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
      const height = Math.round(viewport.height);
      const factory = document.canvasFactory as { create(w: number, h: number): { canvas: HTMLCanvasElement } };
      const { canvas } = factory.create(width, height);
      await page.render({ canvas, viewport }).promise;
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, width, height);
      return (x, y) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
    },
    close: () => task.destroy(),
  };
}

/** Draws the first page `height` pixels high with the PDF renderer of macOS, which Preview and Safari use. Only works on a Mac. */
export function drawOnMac(pdf: Buffer, height: number): (x: number, y: number) => number[] {
  const folder = mkdtempSync(join(tmpdir(), 'pageshutter-'));
  try {
    const [from, to] = [join(folder, 'page.pdf'), join(folder, 'page.png')];
    writeFileSync(from, pdf);
    const colours = '/System/Library/ColorSync/Profiles/sRGB Profile.icc'; // Otherwise it uses those of the display.
    execFileSync('sips', ['-s', 'format', 'png', '--matchTo', colours, '--resampleHeight', String(height), from, '--out', to], { stdio: 'ignore' });
    const pixel = readPng(readFileSync(to));
    // Paper without anything on it is transparent.
    return (x, y) => {
      const [r, g, b, a] = pixel(x, y) as [number, number, number, number];
      return [...[r, g, b].map((value) => Math.round((value * a) / 255 + 255 - a)), 255];
    };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
