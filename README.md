# pageshutter

**Take website screenshots and convert HTML to an image or PDF in Node.js.** Give it a URL or an HTML string and get a
PNG, JPEG, WebP or PDF back, rendered in headless Chromium. Use it from code or from the command line.

- Full-page screenshots, a single element by CSS selector, or a clipped area
- HTML to PNG, JPEG or WebP, for example for Open Graph (`og:image`) images, cards and reports
- Web pages and HTML to PDF, looking as they do on screen, with real text and working links
- One reusable browser for many screenshots, with a concurrency limit
- Dark mode, retina scale, custom headers, cookies and CSS
- Optional blocking of private network addresses for URLs you don't trust
- TypeScript types included

Node 22.18 or later, ESM only.

```bash
npm install @luffyts/pageshutter
```

Installing never downloads a browser. The package uses the first one it finds:

1. the `executablePath` you pass
2. Playwright's Chromium, if installed
3. Google Chrome, if installed

If there is none, the error contains the exact command to install one.
Playwright's headless Chromium is the better choice for servers: in our tests it was 2 to 4 times faster than Chrome on simple pages.

## Use

```js
import { capture, createCapturer } from '@luffyts/pageshutter';

// One capture. Starts and closes a browser.
const { buffer, width, height, status } = await capture('https://example.com', {
  fullPage: true,
  type: 'webp',
});

// Many captures. Starts one browser and reuses it, which is much faster.
const capturer = await createCapturer({ concurrency: 4 });
await capturer.capture('<h1>Hi</h1>', { path: 'hi.png' });
await capturer.close();
```

```bash
npx @luffyts/pageshutter https://example.com -o shot.png --full-page
```

Run `npx @luffyts/pageshutter --help` for every flag.

### Common tasks

```js
// Full-page website screenshot, saved as a file
await capture('https://example.com', { fullPage: true, path: 'page.png' });

// HTML to image: a 1200x630 Open Graph image
await capture('<body style="display: grid; place-items: center; margin: 0; height: 100vh"><h1>Hello</h1></body>', {
  viewport: { width: 1200, height: 630 },
  path: 'og.png',
});

// Screenshot of one element, at retina resolution
await capture('https://example.com', { selector: 'p', scale: 2, path: 'text.webp' });

// Web page to PDF, on A4 paper with a margin
await capture('https://example.com', { path: 'page.pdf', margin: '1cm' });
```

A string that starts with `<` is captured as HTML, any other string as a URL. To be explicit, or for HTML that starts
with text, pass `{ html }` or `{ url }`.

## Options

| Option | Default | |
|---|---|---|
| `type` | from `path`, or `png` | `png`, `jpeg`, `webp` or `pdf` |
| `quality` | jpeg 80, webp 100 | 0-100. WebP is lossless at 100 |
| `path` | | Also write the result to this file |
| `omitBackground` | `false` | Keep transparency. Not for jpeg |
| `viewport` | 1280x800 | Window size in CSS pixels |
| `scale` | 1 | Output pixels per CSS pixel |
| `fullPage` | `false` | Capture the whole scrollable page |
| `selector` | | Capture the first matching element |
| `clip` | | Capture `{ x, y, width, height }`, from the top left of the page |
| `waitUntil` | `load` | `load`, `domcontentloaded` or `networkidle` |
| `waitFor` | | A visible selector, milliseconds, or a function run in the page |
| `timeout` | 30000 | Limit for the whole capture, in milliseconds |
| `colorScheme` | `light` | `light` or `dark` |
| `headers` | | Sent to the captured origin only, and anywhere those requests redirect |
| `cookies` | | `{ name, value, domain?, path?, ... }` |
| `css` | | CSS to add |
| `hide` | | Selectors to remove from the layout |
| `allowUrl` | | `(url) => boolean`, called for every request |

Only for `pdf`:

| Option | Default | |
|---|---|---|
| `format` | `A4` | `A0` to `A6`, `Letter`, `Legal`, `Tabloid` or `Ledger` |
| `landscape` | `false` | Turn the paper on its side |
| `margin` | 0 | Blank edge of every page: `'1cm'`, `'0.5in'`, `20` (pixels), or `{ top, right, bottom, left }` |
| `media` | `screen` | `screen` or `print` styles. See [PDF](#pdf) |

`createCapturer()` takes `concurrency` (4), `executablePath`, `sandbox` (`true`) and `blockPrivateNetwork` (`false`).
`capture()` accepts the last three next to its other options.

The result is `{ buffer, type, width, height, pages, status, url }`. `pages` is only there for a PDF. Error pages are captured like any other page, so check `status`.

## PDF

A PDF always has the whole page, so `selector`, `clip`, `quality` and `omitBackground` do not work with it.

By default it looks like the image would: backgrounds are included, and the page is laid out at the width of `viewport`
and shrunk to fit the paper. For larger text, use a narrower viewport. At `{ width: 794, height: 1123 }` an A4 page is
printed at its real size. An A4 page cannot be laid out narrower than 397 pixels.

With `media: 'print'` the page gets its print styles and is laid out at the width of the paper, like printing from Chrome.
Elements with `position: fixed` are then repeated on every page. With `screen` they appear once, where they are on screen.

A height of `100vh` is a whole sheet of paper in a PDF, so sections that fill the window become taller.

Start a new page where you want one with the CSS `break-before: page`, and keep an element in one piece with
`break-inside: avoid`. You can add both with the `css` option.

Long documents work: the tests export 100 pages. Raise `timeout` if yours take longer than 30 seconds. Content that loads
while scrolling is included for the first 200,000 pixels, about 110 A4 pages in the default window.

Chromium does not print `backdrop-filter`.

## Good to know

**Pages that fill in later.** Fonts and images are waited for, but placeholders that a script replaces after loading are not.
Use `waitFor` with a selector that only exists once the content is there.

**Very tall pages.** Chromium repeats the start of the page in images longer than 16384 pixels (16383 for WebP).
Such captures fail with `IMAGE_TOO_LARGE`. The limit counts output pixels, so at `scale: 2` it is 8192 CSS pixels.
Use `clip` to capture a tall page in parts, or export a PDF, which has no such limit.

**Tall PNGs are slow.** JPEG encodes much faster.

## Capturing untrusted URLs

If other people choose the URLs, turn on `blockPrivateNetwork`. Otherwise they can point your server at internal services
or cloud metadata and read the answer in the image.

```js
const capturer = await createCapturer({ blockPrivateNetwork: true });
```

All browser traffic then goes through a local proxy that only connects to public addresses, including after redirects.
It replaces any system proxy. Keep the sandbox on, and still restrict outbound traffic at the network level:
WebRTC does not go through the proxy.

Pass their input as `{ url }`, not as a plain string, so that it cannot be HTML of their own.

`allowUrl` is for your own rules, such as an allowlist of hosts. Refused requests are never sent, with one exception:
a redirect target is only known once the browser requests it, so the request may go out, but the capture fails and no
image is returned.

## Errors

Every error is a `CaptureError` with a `code`: `INVALID_OPTIONS`, `BROWSER_NOT_FOUND`, `BROWSER_LAUNCH_FAILED`,
`NAVIGATION_FAILED`, `TIMEOUT`, `BLOCKED_URL`, `IMAGE_TOO_LARGE` or `CAPTURE_FAILED`.

## Docker

Install a browser in the image, then run as a non-root user. If Chromium's sandbox cannot start in your container, allow
user namespaces, or pass `sandbox: false` when you trust the pages.

## Develop

```bash
npm run check
```

This type-checks, builds and tests. Tests need Chrome or Playwright's Chromium; set `NO_SANDBOX=1` where the sandbox cannot run.

### Release

Change the version with `npm version <new version> --no-git-tag-version` and merge it into `main`. Then tag that commit on
`main`, for example `v0.1.0`, and push the tag.
The tag starts `.github/workflows/publish.yml`, which tests the package and publishes it to npm.

## Licence

MIT. See the LICENSE file in the package.
