import http from 'node:http';
import { connect } from 'node:net';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createCapturer, type Capturer } from '../src/index.ts';
import { startPublicOnlyProxy } from '../src/security.ts';
import { startFixture, type Fixture } from './helpers.ts';

const sandbox = !process.env.NO_SANDBOX;
let site: Fixture;
beforeAll(async () => void (site = await startFixture()));
afterAll(() => site?.close());

describe('allowUrl', () => {
  let capturer: Capturer;
  beforeAll(async () => void (capturer = await createCapturer({ sandbox })));
  afterAll(() => capturer?.close());
  const only127 = (url: URL): boolean => url.hostname === '127.0.0.1';
  const hosts = (): string[] => site.requests.map((r) => r.headers.host!.split(':')[0]!);

  test('refuses the page itself without requesting it', async () => {
    site.requests.length = 0;
    await expect(capturer.capture(`${site.url}/red`, { allowUrl: () => false })).rejects.toMatchObject({ code: 'BLOCKED_URL' });
    expect(site.requests).toHaveLength(0);
  });

  test('drops refused subresources but still captures', async () => {
    site.requests.length = 0;
    await capturer.capture(`${site.url}/third-party`, { allowUrl: only127 });
    expect(hosts()).toContain('127.0.0.1');
    expect(hosts()).not.toContain('localhost');
  });

  test.each(['/redirect?to=http://localhost:PORT/red', '/sub-redirect'])('fails when %s redirects to a refused URL', async (path) => {
    await expect(capturer.capture(site.url + path.replace('PORT', String(site.port)), { allowUrl: only127 }))
      .rejects.toMatchObject({ code: 'BLOCKED_URL', url: expect.stringContaining('localhost') });
  });

  test('covers sockets', async () => {
    const asked: string[] = [];
    await capturer.capture(
      { html: `<script>new WebSocket('ws://127.0.0.1:${site.port}/socket')</script>` },
      { waitFor: 300, allowUrl: (url) => (asked.push(url.href), false) },
    );
    expect(asked).toContain(`ws://127.0.0.1:${site.port}/socket`);
  });

  test('passes on an error thrown by the callback', async () => {
    await expect(capturer.capture(site.url, { allowUrl: () => { throw new Error('policy down'); } })).rejects.toThrow('policy down');
  });
});

describe('blockPrivateNetwork', () => {
  let capturer: Capturer;
  beforeAll(async () => void (capturer = await createCapturer({ sandbox, blockPrivateNetwork: true })));
  afterAll(() => capturer?.close());

  test.each(['127.0.0.1', 'localhost', '2130706433'])('refuses %s without a request reaching it', async (host) => {
    site.requests.length = 0;
    await expect(capturer.capture(`http://${host}:${site.port}/red`)).rejects.toMatchObject({ code: 'BLOCKED_URL' });
    expect(site.requests).toHaveLength(0);
  });

  test('refuses private subresources, frames, fetches and sockets', async () => {
    site.requests.length = 0;
    await capturer.capture({
      html: `<img src="${site.url}/blue.svg"><iframe src="${site.url}/red"></iframe>
        <script>fetch('${site.url}/red',{mode:'no-cors'}).catch(()=>{});new WebSocket('ws://127.0.0.1:${site.port}')</script>`,
    }, { waitFor: 300 });
    expect(site.requests).toHaveLength(0);
  });
});

describe('proxy', () => {
  test('forwards allowed traffic, checks each connection, and closes', async () => {
    const proxy = await startPublicOnlyProxy((address) => address === '127.0.0.1');
    const { hostname, port } = new URL(proxy.server);

    const reply = await new Promise<string>((resolve, reject) => {
      http.get({ host: hostname, port, path: `${site.url}/red` }, async (res) => resolve((await res.toArray()).join(''))).on('error', reject);
    });
    expect(reply).toContain('Red');

    const tunnel = (target: string, send = ''): Promise<string> => new Promise((resolve, reject) => {
      let text = '';
      const socket = connect(Number(port), hostname, () => socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
      socket.on('data', (d) => {
        if (!text && send) socket.write(send);
        text += d;
      }).on('close', () => resolve(text)).on('error', reject);
    });
    const page = await tunnel(`127.0.0.1:${site.port}`, 'GET /red HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n');
    expect(page).toMatch(/^HTTP\/1.1 200[^]*Red/);
    expect(await tunnel('10.0.0.1:80')).toMatch(/^HTTP\/1.1 403/);

    await proxy.close();
    await expect(fetch(proxy.server)).rejects.toThrow();
  });
});
