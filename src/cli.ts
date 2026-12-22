#!/usr/bin/env node
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import { capture } from './browser.ts';
import { InvalidOptionsError } from './errors.ts';
import type { CaptureOptions, ImageType } from './options.ts';

const HELP = `Usage: pageshutter <url> -o <file> [options]

Output
  -o, --output <file>       Image to write (.png, .jpg, .jpeg or .webp)
      --type <type>         png, jpeg or webp, if the file name does not say
      --quality <0-100>     For jpeg and webp
      --omit-background     Keep transparent backgrounds

Area
      --width <px>          Window width (default 1280)
      --height <px>         Window height (default 800)
      --scale <n>           Output pixels per CSS pixel (default 1)
      --full-page           Capture the whole page
      --selector <css>      Capture one element

Page
      --wait-until <event>  load, domcontentloaded or networkidle (default load)
      --wait-for <css|ms>   Wait for a visible element or a time
      --timeout <ms>        Limit for the whole capture (default 30000)
      --dark                Use the dark colour scheme
      --hide <css>          Remove matching elements (repeatable)
      --css <css>           Add CSS to the page
      --header <"N: v">     Request header for the page's own origin (repeatable)

Browser
      --block-private-network  Refuse private and local addresses
      --executable-path <file> Browser to use
      --no-sandbox             Turn Chromium's sandbox off
  -h, --help
  -v, --version
`;

function number(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (value.trim() === '' || Number.isNaN(n)) throw new InvalidOptionsError(`--${flag} must be a number, not "${value}".`);
  return n;
}

function parseHeaders(lines: string[] | undefined): Record<string, string> | undefined {
  if (!lines) return undefined;
  return Object.fromEntries(lines.map((line) => {
    const colon = line.indexOf(':');
    if (colon < 1) throw new InvalidOptionsError('--header must look like "Name: value".');
    return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
  }));
}

function parse(args: string[]) {
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      options: {
        output: { type: 'string', short: 'o' }, type: { type: 'string' }, quality: { type: 'string' },
        'omit-background': { type: 'boolean' }, width: { type: 'string' }, height: { type: 'string' },
        scale: { type: 'string' }, 'full-page': { type: 'boolean' }, selector: { type: 'string' },
        'wait-until': { type: 'string' }, 'wait-for': { type: 'string' }, timeout: { type: 'string' },
        dark: { type: 'boolean' }, hide: { type: 'string', multiple: true }, css: { type: 'string' },
        header: { type: 'string', multiple: true }, 'block-private-network': { type: 'boolean' },
        'executable-path': { type: 'string' }, 'no-sandbox': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (error) {
    throw new InvalidOptionsError((error as Error).message);
  }
}

async function main(): Promise<void> {
  const { values: v, positionals } = parse(process.argv.slice(2));
  if (v.help) return void process.stdout.write(HELP);
  if (v.version) {
    const { version } = createRequire(import.meta.url)('../package.json') as { version: string };
    return void process.stdout.write(`${version}\n`);
  }
  const [input, ...extra] = positionals;
  if (!input || extra.length) throw new InvalidOptionsError('Pass exactly one URL. See --help.');
  if (input.trimStart().startsWith('<')) {
    throw new InvalidOptionsError('That looks like HTML, but the command line only captures URLs. To capture HTML, call capture() from code.');
  }
  if (!v.output) throw new InvalidOptionsError('Say where to write the image with -o <file>.');

  const waitFor = v['wait-for'];
  const url = /^[a-z][a-z\d+.-]*:\/\//i.test(input) ? input : `https://${input}`;
  const result = await capture({ url }, {
    path: v.output,
    type: v.type as ImageType | undefined,
    quality: number(v.quality, 'quality'),
    omitBackground: v['omit-background'],
    viewport: { width: number(v.width, 'width') ?? 1280, height: number(v.height, 'height') ?? 800 },
    scale: number(v.scale, 'scale'),
    fullPage: v['full-page'],
    selector: v.selector,
    waitUntil: v['wait-until'] as CaptureOptions['waitUntil'],
    waitFor: waitFor !== undefined && /^\d+$/.test(waitFor) ? Number(waitFor) : waitFor,
    timeout: number(v.timeout, 'timeout'),
    colorScheme: v.dark ? 'dark' : undefined,
    hide: v.hide,
    css: v.css,
    headers: parseHeaders(v.header),
    blockPrivateNetwork: v['block-private-network'],
    executablePath: v['executable-path'],
    sandbox: !v['no-sandbox'],
  });
  if (result.status !== undefined && result.status >= 400) {
    process.stderr.write(`Warning: the page answered with HTTP ${result.status}.\n`);
  }
  process.stdout.write(`${v.output} (${result.width}x${result.height}, ${Math.ceil(result.buffer.length / 1024)} KB)\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = error instanceof InvalidOptionsError ? 2 : 1;
});
