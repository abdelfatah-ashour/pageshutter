import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { RED, startFixture, type Fixture } from './helpers.ts';
import { readPdf } from './read-pdf.ts';

let site: Fixture;
let dir: string;
beforeAll(async () => {
  site = await startFixture();
  dir = await mkdtemp(join(tmpdir(), 'pageshutter-'));
});
afterAll(async () => {
  site?.close();
  await rm(dir, { recursive: true });
});

// Runs the source directly: Node 22.18+ strips the types.
function cli(...args: string[]): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const flags = process.env.NO_SANDBOX ? ['--no-sandbox'] : [];
    const child = spawn(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), ...args, ...flags]);
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', (code) => resolve({ code, out, err }));
  });
}

test('captures to a file', async () => {
  const file = join(dir, 'shot.jpg');
  const result = await cli(`${site.url}/tall?h=1000`, '-o', file, '--full-page', '--width', '300', '--scale', '2');
  expect(result).toMatchObject({ code: 0, err: '' });
  expect(result.out).toContain('600x2000');
  expect((await readFile(file)).subarray(0, 3).toString('hex')).toBe('ffd8ff');
});

test('exports a PDF', async () => {
  const file = join(dir, 'page.pdf');
  const result = await cli(`${site.url}/print-styles`, '-o', file, '--format', 'Letter', '--landscape', '--margin', '1in', '--media', 'print');
  expect(result).toMatchObject({ code: 0, err: '' });
  expect(result.out).toMatch(/page\.pdf \(1 page, \d+ KB\)/);
  const pdf = await readPdf(await readFile(file));
  expect(await pdf.paper(1)).toEqual([279, 216]);
  const pixel = await pdf.draw(1, 1056);
  expect(pixel(110, 110)).toEqual(RED); // The print styles make it red.
  expect(pixel(80, 110)).not.toEqual(RED);
});

test('warns about an error status', async () => {
  const result = await cli(`${site.url}/missing`, '-o', join(dir, 'x.png'));
  expect(result).toMatchObject({ code: 0, err: expect.stringContaining('404') });
});

test.each([
  ['no URL', ['-o', 'x.png']], ['no output', ['https://example.com']], ['an unknown flag', ['https://example.com', '--nope']],
  ['a bad number', ['https://example.com', '-o', 'x.png', '--width', 'wide']], ['a file URL', ['file:///etc/hosts', '-o', 'x.png']],
])('exits with 2 for %s', async (_name, args) => {
  const { code, err } = await cli(...args);
  expect(code).toBe(2);
  expect(err).not.toContain('    at ');
});

test.each(['<h1>Hi</h1>', '\n <p>x', 'Hi <b>you</b>'])('explains that %j is not a URL', async (html) => {
  const { code, err } = await cli(html, '-o', join(dir, 'x.png'));
  expect(code).toBe(2);
  expect(err).toMatch(/only captures URLs|Not a valid URL/);
  expect(err).not.toContain('{ html }'); // That advice only makes sense in code.
});

test('help and version', async () => {
  expect((await cli('--help')).out).toContain('Usage');
  expect((await cli('--version')).out).toMatch(/^\d+\.\d+\.\d+/);
});
