import { createRequire } from 'node:module';
import { dirname, join, sep } from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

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
