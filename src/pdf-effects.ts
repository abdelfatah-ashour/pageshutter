import { deflateSync, inflateSync } from 'node:zlib';

/** How coordinates are transformed: x' = ax + cy + e and y' = bx + dy + f. */
type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];
/** An object of a PDF: its properties and, for a stream, the data that follows them, as it is in the file. */
interface PdfObject { dict: string; data?: Buffer }

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const MATRIX = /\/Matrix \[([^\]]*)\]/;
const BOX = /\/BBox \[([^\]]*)\]/;

/**
 * Makes macOS draw shadows, masks and gradients the way other PDF readers do.
 *
 * Chromium scales every page down, and draws effects in groups that have coordinates of their own. The renderer of
 * macOS, which Preview and Safari use, applies that scale twice to the area of a mask, so blurred shadows become solid
 * boxes. It also places the gradients in a group as if they were directly on the page. Both go away when a group has the
 * same coordinates as the page, so this moves the transformation from around a group to inside it. It looks the same in
 * every other reader.
 *
 * A PDF that is not built as expected is returned as it is.
 */
export function fixEffectsForMac(pdf: Buffer): Buffer {
  try {
    return rewrite(pdf);
  } catch (error) {
    if (error instanceof UnexpectedPdf) return pdf;
    throw error;
  }
}

class UnexpectedPdf extends Error {}

function rewrite(pdf: Buffer): Buffer {
  const { header, objects, trailer } = read(pdf);
  const changed = new Map<number, PdfObject>();
  const moved = new Map<string, number>();
  let last = Math.max(...objects.keys());

  const get = (number: number): PdfObject => objects.get(number) ?? unexpected();
  /** Adds the version of an object for one place on the page, or finds it if there is one already. */
  const move = (number: number, at: Matrix, create: (object: PdfObject) => PdfObject): number => {
    const key = `${number} ${format(at)}`;
    const known = moved.get(key);
    if (known !== undefined) return known;
    const added = ++last;
    moved.set(key, added);
    changed.set(added, create(get(number)));
    return added;
  };

  const effects = new Map<number, boolean>();
  /** Whether a group has a mask or a pattern somewhere in it. Others are drawn right already. */
  const hasEffects = (number: number): boolean => {
    let found = effects.get(number);
    if (found === undefined) {
      const { dict } = get(number);
      found = isGroup(dict) && (dict.includes('/Pattern <<')
        || references(dict).some((child) => hasMask(get(child).dict) || hasEffects(child)));
      effects.set(number, found);
    }
    return found;
  };

  const moveGroup = (number: number, at: Matrix): number => move(number, at, (object) => {
    const { dict, text } = decode(object);
    if (MATRIX.test(dict)) unexpected();
    const [left, top, right, bottom] = numbers(BOX.exec(dict)?.[1], 4) as [number, number, number, number];
    const corners = [[left, top], [right, top], [left, bottom], [right, bottom]].map(([x, y]) => apply(at, x!, y!));
    const [xs, ys] = [corners.map(([x]) => x), corners.map(([, y]) => y)];
    const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const content = moveContent(dict.replace(BOX, () => `/BBox [${format(box)}]`), text, at, true);
    return encode(content.dict, `${format(at)} cm\n${content.text}`);
  });
  const moveMask = (number: number, at: Matrix): number => move(number, at, ({ dict }) => (
    { dict: dict.replace(/\/G (\d+) 0 R/, (_, group: string) => `/G ${moveGroup(Number(group), at)} 0 R`) }
  ));
  const movePattern = (number: number, at: Matrix): number => move(number, at, ({ dict, data }) => {
    const own = MATRIX.exec(dict)?.[1];
    const matrix = `/Matrix [${format(multiply(own === undefined ? IDENTITY : numbers(own, 6) as unknown as Matrix, at))}]`;
    return { dict: own === undefined ? dict.replace('<<', () => `<<${matrix}\n`) : dict.replace(MATRIX, () => matrix), data };
  });

  /** Follows the transformations in drawing commands, and moves what they use. `start` is where the commands begin. */
  function moveContent(dict: string, text: string, start: Matrix, inGroup: boolean): { dict: string; text: string } {
    const names = new Map<string, string>();
    const rename = (kind: 'G' | 'X' | 'P', number: number): string => {
      names.set(`/${kind}${number}`, `/${{ G: 'ExtGState', X: 'XObject', P: 'Pattern' }[kind]} <<`);
      return `/${kind}${number}`;
    };
    const find = (name: string): number => Number(new RegExp(`/${name} (\\d+) 0 R`).exec(dict)?.[1] ?? unexpected());
    const saved: Matrix[] = [];
    let at = start;
    // Chromium writes one command per line.
    const lines = text.split('\n').map((line) => {
      if (line === 'q') saved.push(at);
      else if (line === 'Q') at = saved.pop() ?? unexpected();
      else if (line.endsWith(' cm')) at = multiply(numbers(line.slice(0, -3), 6) as unknown as Matrix, at);
      else if (line.endsWith(' gs')) {
        const state = find(line.slice(1, -3));
        const back = invert(at);
        if (hasMask(get(state).dict) && back) return `${format(back)} cm\n${rename('G', moveMask(state, at))} gs\n${format(at)} cm`;
      } else if (line.endsWith(' Do')) {
        const group = find(line.slice(1, -3));
        const back = invert(at);
        if (hasEffects(group) && back) return `q\n${format(back)} cm\n${rename('X', moveGroup(group, at))} Do\nQ`;
      } else if (inGroup && /(^|\/)P\d+ scn$/i.test(line)) {
        // A pattern has the coordinates its group starts with, whatever the transformation is by now.
        return line.replace(/\/(P\d+) (scn)$/i, (_, name: string, command: string) => `${rename('P', movePattern(find(name), start))} ${command}`);
      }
      return line;
    });
    for (const [name, list] of names) {
      if (!dict.includes(list)) unexpected();
      dict = dict.replace(list, () => `${list}${name} ${name.slice(2)} 0 R\n`);
    }
    return { dict, text: lines.join('\n') };
  }

  for (const [number, { dict }] of objects) {
    if (!/\/Type \/Page\b/.test(dict)) continue;
    const contents = Number(/\/Contents (\d+) 0 R/.exec(dict)?.[1] ?? unexpected());
    const before = decode(get(contents));
    const page = moveContent(dict, before.text, IDENTITY, false);
    if (page.dict === dict) continue;
    changed.set(number, { dict: page.dict });
    changed.set(contents, encode(before.dict, page.text));
  }
  if (changed.size === 0) return pdf;
  return write(header, new Map([...objects, ...changed]), trailer);
}

function unexpected(): never {
  throw new UnexpectedPdf();
}

const isGroup = (dict: string): boolean => dict.includes('/Subtype /Form');
const hasMask = (dict: string): boolean => dict.includes('/SMask <<');
const references = (dict: string): number[] => [...dict.matchAll(/(\d+) 0 R\b/g)].map((match) => Number(match[1]));

function numbers(text: string | undefined, count: number): number[] {
  const values = text?.trim().split(/\s+/).map(Number) ?? [];
  return values.length === count && values.every(Number.isFinite) ? values : unexpected();
}

/** PDF has no notation for very small or large numbers such as 1e-9. */
const format = (values: readonly number[]): string => values.map((value) => String(Number(value.toFixed(8))).includes('e')
  ? value.toFixed(8) : Number(value.toFixed(8))).join(' ');

function apply([a, b, c, d, e, f]: Matrix, x: number, y: number): [x: number, y: number] {
  return [a * x + c * y + e, b * x + d * y + f];
}

/** The transformation that does `first`, and then `second`. */
function multiply(first: Matrix, second: Matrix): Matrix {
  const [a, b, c, d] = second;
  const [e, f] = apply(second, first[4], first[5]);
  return [first[0] * a + first[1] * c, first[0] * b + first[1] * d, first[2] * a + first[3] * c, first[2] * b + first[3] * d, e, f];
}

/** Undefined if everything is flattened to a line or a point, which is not visible anyway. */
function invert([a, b, c, d, e, f]: Matrix): Matrix | undefined {
  const size = a * d - b * c;
  if (Math.abs(size) < 1e-9) return undefined;
  return [d / size, -b / size, -c / size, a / size, (c * f - d * e) / size, (b * e - a * f) / size];
}

const COMPRESSED = '/Filter /FlateDecode\n';

/** The drawing commands of a page or a group. */
function decode({ dict, data }: PdfObject): { dict: string; text: string } {
  if (!data) return unexpected();
  if (!dict.includes('/Filter')) return { dict, text: data.toString('latin1') };
  if (!dict.includes(COMPRESSED)) return unexpected();
  return { dict: dict.replace(COMPRESSED, ''), text: inflateSync(data).toString('latin1') };
}

function encode(dict: string, text: string): PdfObject {
  const plain = Buffer.from(text, 'latin1');
  const small = deflateSync(plain);
  if (small.length + COMPRESSED.length >= plain.length) return { dict, data: plain };
  return { dict: dict.replace('<<', () => `<<${COMPRESSED}`), data: small };
}

function read(pdf: Buffer): { header: Buffer; objects: Map<number, PdfObject>; trailer: string } {
  const trailer = pdf.toString('latin1', pdf.lastIndexOf('trailer'));
  const index = Number(/startxref\s+(\d+)/.exec(trailer)?.[1] ?? unexpected());
  const count = Number(/^xref\n0 (\d+)\n/.exec(pdf.toString('latin1', index, index + 40))?.[1] ?? unexpected());
  const entries = pdf.indexOf('0000000000 65535 f', index);
  const objects = new Map<number, PdfObject>();
  let first = index;
  for (let number = 1; number < count; number++) {
    // Every entry of the index is 20 bytes long: the position of the object, and `n` if it is in use.
    const entry = pdf.toString('latin1', entries + number * 20, entries + number * 20 + 18);
    if (!entry.endsWith('n')) continue;
    const position = Number(entry.slice(0, 10));
    first = Math.min(first, position);
    const body = pdf.subarray(position + `${number} 0 obj\n`.length, pdf.indexOf('\nendobj', position));
    const stream = body.indexOf('stream\n');
    if (stream === -1) {
      objects.set(number, { dict: body.toString('latin1') });
      continue;
    }
    const dict = body.toString('latin1', 0, stream).trimEnd();
    const start = body.byteOffset - pdf.byteOffset + stream + 'stream\n'.length;
    objects.set(number, { dict, data: pdf.subarray(start, start + Number(/\/Length (\d+)/.exec(dict)?.[1] ?? unexpected())) });
  }
  return { header: pdf.subarray(0, first), objects, trailer };
}

/** Writes the objects that are in use. The ones that were moved are left out. */
function write(header: Buffer, objects: Map<number, PdfObject>, trailer: string): Buffer {
  const used = new Set<number>();
  const queue = references(trailer);
  for (let number = queue.pop(); number !== undefined; number = queue.pop()) {
    const object = objects.get(number);
    if (!object || used.has(number)) continue;
    used.add(number);
    queue.push(...references(object.dict));
  }

  const parts: Buffer[] = [header];
  let position = header.length;
  const add = (part: Buffer): void => { parts.push(part); position += part.length; };
  const size = Math.max(...used) + 1;
  const index = new Array<string>(size).fill('0000000000 65535 f \n');
  for (const number of [...used].sort((a, b) => a - b)) {
    const { dict, data } = objects.get(number)!;
    index[number] = `${String(position).padStart(10, '0')} 00000 n \n`;
    if (data) {
      add(Buffer.from(`${number} 0 obj\n${dict.replace(/\/Length \d+/, `/Length ${data.length}`)} stream\n`, 'latin1'));
      add(data);
      add(Buffer.from('\nendstream\nendobj\n'));
    } else add(Buffer.from(`${number} 0 obj\n${dict}\nendobj\n`, 'latin1'));
  }
  const end = trailer.replace(/\/Size \d+/, `/Size ${size}`).replace(/startxref\s+\d+/, `startxref\n${position}`);
  add(Buffer.from(`xref\n0 ${size}\n${index.join('')}${end}`, 'latin1'));
  return Buffer.concat(parts);
}
