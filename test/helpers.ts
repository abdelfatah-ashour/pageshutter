import http, { type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { inflateSync } from 'node:zlib';
import { allElements } from './all-elements.ts';

const SVG = (colour: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="${colour}"/></svg>`;

const PAGES: Record<string, string> = {
  '/red': '<body style="margin:0;background:#f00"><h1>Red</h1>',
  '/box': '<body style="margin:0"><div id="box" style="position:absolute;left:50px;top:900px;width:120px;height:80px;background:#00f"></div>',
  '/lazy': '<body style="margin:0"><div style="height:6000px"></div><img loading="lazy" src="/slow.svg?ms=300" width="100" height="100" style="display:block"><img loading="lazy" src="/blue.svg" style="display:none">',
  '/scroll-loader': `<body style="margin:0"><div style="height:3000px"></div><div id="late" style="height:100px"></div>
    <script>new IntersectionObserver((e)=>{if(e[0].isIntersecting)late.style.background='#0f0'}).observe(late)</script>`,
  '/never-idle': '<body style="margin:0;background:#0f0"><script>setInterval(()=>fetch("/ping?"+Math.random()),50)</script>',
  '/hangs': '<img src="/never.svg">',
  '/late-content': '<body style="margin:0"><script>setTimeout(()=>{document.body.innerHTML=\'<div id="done" style="height:800px;background:#0f0">ok</div>\'},300)</script>',
  '/banner': '<body style="margin:0;background:#0f0"><div class="cookie" style="position:fixed;inset:0;background:#f00"></div>',
  '/scheme': '<style>body{margin:0;background:#fff}@media(prefers-color-scheme:dark){body{background:#000}}</style>',
  '/print-styles': '<style>body{margin:0;background:#0f0}@media print{body{background:#f00}}</style>',
  // Says which breakpoint applies, and has a 640px wide box, which is half of the default viewport.
  '/responsive': `<style>body{margin:0}p::after{content:'phone'}@media(min-width:600px){p::after{content:'tablet'}}
    @media(min-width:1280px){p::after{content:'desktop'}}div{width:640px;height:100px;background:#00f}</style><div></div><p>`,
  // The box is 1000px from the top, and the page is 3000px tall.
  '/long': '<body style="margin:0;height:3000px;background:#0f0"><div style="position:absolute;top:1000px;width:100%;height:100px;background:#00f"></div>',
  // A header and a cookie bar that stay in place while the page scrolls, over 100 numbered lines of 50px each.
  '/fixed': `<style>body{margin:0;position:relative}#in{padding:0 200px}.bar{position:fixed;left:0;right:0;height:60px;background:#f00}p{margin:0;height:50px}</style>
    <div id="in"><div class="bar" style="top:0">HEADER</div><div class="bar" style="bottom:0;background:#00f">COOKIES</div></div><div style="height:60px"></div>
    <script>for(let i=1;i<=100;i++)document.write('<p>line'+i+'</p>')</script>`,
  // The box is 200px from the right edge, where a right-to-left page starts.
  '/rtl': '<html dir="rtl"><body style="margin:0"><p>مرحبا</p><div style="margin-right:200px;width:100px;height:100px;background:#00f"></div>',
  // Sites park skip links and closed menus just outside the window.
  '/parked': `<body style="margin:0"><a style="position:fixed;left:100%;top:0;width:200px;height:50px;background:#f00">PARKED</a>
    <div style="width:640px;height:100px;background:#00f"></div>`,
  // A carousel whose later slides are out of sight, below a box that is half of the window wide.
  '/carousel': `<body style="margin:0"><div style="width:640px;height:100px;background:#00f"></div><div style="overflow:auto;display:flex">
    ${`<div style="position:relative;flex:none;width:700px;height:200px"><div style="position:absolute;left:0;width:690px;height:200px;background:#f00"></div></div>`.repeat(4)}</div>`,
  // A decoration that is centred in another one, each with a transform.
  '/centred': `<style>body{margin:0}.c{position:absolute;left:50%;top:50%;width:900px;height:200px;transform:translate(-50%,-50%)}</style>
    <div style="width:640px;height:100px;background:#00f"></div>
    <div style="position:relative;height:200px"><div class="c"><div class="c"><div class="c" style="background:#f00"></div></div></div></div>`,
  // A table that is wider than the window, which can be scrolled to.
  '/wide': '<body style="margin:0"><div style="width:3840px;height:300px;background:linear-gradient(90deg,#00f 50%,#f00 50%)"></div>',
  // A sidebar as tall as the window, whose own content is scrolled down to item 41.
  '/sidebar': `<!doctype html><body style="margin:0"><div id="side" style="height:100vh;overflow:auto"></div>
    <script>for(let i=1;i<=100;i++)side.innerHTML+='<div style="height:40px">item'+i+'</div>';side.scrollTop=1600</script>`,
  // A frame from another site that is out of sight, so Chromium does not draw it.
  '/frame-below': '<body style="margin:0;background:#0f0"><div style="height:5000px"></div><iframe src="http://localhost:PORT/red"></iframe>',
  // A blurred shadow, and a gradient of which the mask hides the right half. Both are away from the corner of the page.
  '/effects': `<style>body{margin:0}div{position:absolute;top:600px;width:200px;height:200px}</style>
    <div style="left:300px;background:#00f;box-shadow:0 0 60px #000"></div>
    <div style="left:800px;background:linear-gradient(red 50%,#00f 50%);mask:linear-gradient(90deg,#000 50%,transparent 50%)"></div>`,
  '/animated': '<style>body{margin:0}@keyframes a{from{background:#f00}to{background:#0f0}}div{height:800px;animation:a 60s forwards}</style><div></div>',
  // 50px bands whose colour encodes their position, so repeated or missing parts are easy to spot.
  '/tall': `<body style="margin:0"><script>const n=new URLSearchParams(location.search).get('h')/50;for(let i=0;i<n;i++){
    const d=document.createElement('div');d.style.cssText='height:50px;background:rgb('+(i%256)+','+(i>>8)*60+',200)';document.body.append(d)}</script>`,
  '/third-party': '<body style="margin:0"><img src="http://localhost:PORT/blue.svg" style="display:block"><img src="/blue.svg">',
  '/sub-redirect': '<img src="/redirect?to=http://localhost:PORT/blue.svg">',
};

export interface Fixture {
  url: string;
  port: number;
  requests: IncomingMessage[];
  close(): void;
}

export async function startFixture(): Promise<Fixture> {
  const requests: IncomingMessage[] = [];
  const server = http.createServer((req, res) => {
    requests.push(req);
    const url = new URL(req.url!, 'http://127.0.0.1');
    const svg = (colour: string): void => void res.writeHead(200, { 'content-type': 'image/svg+xml' }).end(SVG(colour));
    if (url.pathname === '/never.svg') return;
    if (url.pathname === '/slow.svg') return void setTimeout(svg, Number(url.searchParams.get('ms')), '#0f0');
    if (url.pathname === '/blue.svg') return svg('#00f');
    if (url.pathname === '/redirect') return void res.writeHead(302, { location: url.searchParams.get('to')! }).end();
    if (url.pathname === '/echo-cookie') return void res.writeHead(200, { 'content-type': 'text/html' }).end(req.headers.cookie === 'a=b' ? '<body style="background:#0f0">' : 'no');
    if (url.pathname === '/csp') {
      res.setHeader('content-security-policy', "default-src 'none'; style-src 'none'");
      return void res.writeHead(200, { 'content-type': 'text/html' }).end('<body><p>csp</p>');
    }
    if (url.pathname === '/all-elements') {
      return void res.writeHead(200, { 'content-type': 'text/html' }).end(allElements(Number(url.searchParams.get('pages'))));
    }
    const page = PAGES[url.pathname]?.replaceAll('PORT', String(port));
    res.writeHead(page ? 200 : 404, { 'content-type': 'text/html' }).end(page ?? '<body style="background:#f00">Not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`, port, requests,
    close: () => { server.close(); server.closeAllConnections(); },
  };
}

/** Decodes an 8-bit PNG and returns a function that reads one pixel as [r, g, b, a]. */
export function readPng(png: Buffer): (x: number, y: number) => number[] {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const channels = png[25] === 6 ? 4 : 3;
  const parts: Buffer[] = [];
  for (let i = 8; i < png.length; i += 12 + png.readUInt32BE(i)) {
    if (png.toString('latin1', i + 4, i + 8) === 'IDAT') parts.push(png.subarray(i + 8, i + 8 + png.readUInt32BE(i)));
  }
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[y * stride + x - channels]! : 0;
      const b = y ? out[(y - 1) * stride + x]! : 0;
      const c = y && x >= channels ? out[(y - 1) * stride + x - channels]! : 0;
      const p = a + b - c;
      const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
      const guess = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter]!;
      out[y * stride + x] = raw[y * (stride + 1) + 1 + x]! + guess;
    }
  }
  return (x, y) => {
    const i = y * stride + x * channels;
    return [out[i]!, out[i + 1]!, out[i + 2]!, channels === 4 ? out[i + 3]! : 255];
  };
}

export const GREEN: number[] = [0, 255, 0, 255];
export const RED: number[] = [255, 0, 0, 255];
export const BLUE: number[] = [0, 0, 255, 255];
