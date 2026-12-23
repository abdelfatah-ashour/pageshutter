import { describe, expect, test } from 'vitest';
import { resolveCapture, resolveConcurrency, type CaptureInput, type CaptureOptions } from '../src/options.ts';
import { isPublicAddress } from '../src/security.ts';

const URL_ = 'https://example.com';

describe('resolveCapture', () => {
  test('fills in defaults', () => {
    expect(resolveCapture(URL_)).toMatchObject({
      type: 'png', scale: 1, waitUntil: 'load', timeout: 30_000, viewport: { width: 1280, height: 800 }, hide: [],
    });
  });

  test.each([['a.png', 'png'], ['a.JPG', 'jpeg'], ['a.jpeg', 'jpeg'], ['a.webp', 'webp'], ['a.PDF', 'pdf']])('takes the type from %s', (path, type) => {
    expect(resolveCapture(URL_, { path }).type).toBe(type);
  });

  test('prefers an explicit type over the file name', () => {
    expect(resolveCapture(URL_, { path: 'a.png', type: 'webp' }).type).toBe('webp');
  });

  test.each(['<h1>Hi</h1>', '<!doctype html><p>x', '\n  <p>x', '\uFEFF<p>x', '<a href="https://example.com">x</a>'])('takes %j as HTML', (html) => {
    expect(resolveCapture(html).target).toEqual({ html });
  });

  test('takes a string that does not start with a tag as a URL', () => {
    expect(resolveCapture(`${URL_}/?q=<b>`).target).toEqual({ url: new URL(`${URL_}/?q=<b>`) });
    expect(() => resolveCapture('Hi <b>you</b>')).toThrow('{ html }');
  });

  test.each<[string, CaptureInput, CaptureOptions]>([
    ['a file URL', 'file:///etc/passwd', {}],
    ['a javascript URL', 'javascript:alert(1)', {}],
    ['a chrome URL', 'chrome://version', {}],
    ['text that is no URL', 'nope', {}],
    ['HTML passed as { url }', { url: '<p>x' }, {}],
    ['an unknown extension', URL_, { path: 'a.gif' }],
    ['png quality', URL_, { quality: 50 }],
    ['quality above 100', URL_, { type: 'jpeg', quality: 101 }],
    ['a transparent jpeg', URL_, { type: 'jpeg', omitBackground: true }],
    ['a zero-width viewport', URL_, { viewport: { width: 0, height: 10 } }],
    ['a negative scale', URL_, { scale: -1 }],
    ['selector with fullPage', URL_, { selector: 'p', fullPage: true }],
    ['an empty clip', URL_, { clip: { x: 0, y: 0, width: 0, height: 5 } }],
    ['a NaN timeout', URL_, { timeout: Number.NaN }],
    ['pdf quality', URL_, { type: 'pdf', quality: 50 }],
    ['a transparent pdf', URL_, { type: 'pdf', omitBackground: true }],
    ['a pdf of one element', URL_, { type: 'pdf', selector: 'p' }],
    ['a clipped pdf', URL_, { type: 'pdf', clip: { x: 0, y: 0, width: 5, height: 5 } }],
    ['an unknown paper size', URL_, { type: 'pdf', format: 'A9' as 'A4' }],
    ['an unknown media type', URL_, { type: 'pdf', media: 'tv' as 'print' }],
    ['a margin in an unknown unit', URL_, { type: 'pdf', margin: '2em' }],
    ['a negative margin', URL_, { type: 'pdf', margin: { top: -1 } }],
    ['margins that cover the whole paper', URL_, { type: 'pdf', margin: '11cm' }],
    ['a window too wide to fit the paper', URL_, { type: 'pdf', viewport: { width: 8000, height: 800 } }],
    ['a paper size for an image', URL_, { format: 'A4' }],
    ['landscape for an image', URL_, { landscape: true }],
    ['a margin for an image', URL_, { margin: 10 }],
    ['print styles for an image', URL_, { media: 'print' }],
    ['headers for HTML', { html: '' }, { headers: { a: 'b' } }],
    ['headers for an HTML string', '<p>x', { headers: { a: 'b' } }],
    ['a cookie without domain for HTML', { html: '' }, { cookies: [{ name: 'a', value: 'b' }] }],
  ])('rejects %s', (_name, input, options) => {
    expect(() => resolveCapture(input, options)).toThrow(expect.objectContaining({ code: 'INVALID_OPTIONS' }));
  });

  test('rejects a bad concurrency', () => {
    expect(() => resolveConcurrency(0)).toThrow('concurrency');
  });
});

describe('isPublicAddress', () => {
  test.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700::1111'])('%s is public', (a) => expect(isPublicAddress(a)).toBe(true));
  test.each([
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1',
    '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::7f00:1',
    '2002:7f00:1::', '2001:db8::1', 'localhost', '',
  ])('%s is not', (a) => expect(isPublicAddress(a)).toBe(false));
});
