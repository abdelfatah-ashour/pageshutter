import { lookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';
import http from 'node:http';
import { BlockList, connect, isIP, type AddressInfo, type LookupFunction, type Socket } from 'node:net';
import type { BrowserContext, Request } from 'playwright-core';
import { BlockedUrlError } from './errors.ts';
import type { ResolvedCapture } from './options.ts';

// IPv4: everything except these ranges is public.
const privateV4 = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) privateV4.addSubnet(net, prefix, 'ipv4');

// IPv6: only global unicast is public, minus the ranges that can wrap an IPv4 address or are reserved.
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const reservedV6 = new BlockList();
for (const [net, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) {
  reservedV6.addSubnet(net, prefix, 'ipv6');
}

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !privateV4.check(address, 'ipv4');
  if (family === 6) return globalV6.check(address, 'ipv6') && !reservedV6.check(address, 'ipv6');
  return false;
}

/** Resolves a host to its public addresses only. Empty when it has none. */
async function publicAddresses(hostname: string, isAllowed = isPublicAddress): Promise<LookupAddress[]> {
  const host = hostname.replace(/^\[|\]$/g, '');
  const family = isIP(host);
  const all = family ? [{ address: host, family }] : await lookup(host, { all: true });
  return all.filter((a) => isAllowed(a.address));
}

/** True when the host resolves, but only to private addresses. */
export async function isPrivateHost(hostname: string): Promise<boolean> {
  return publicAddresses(hostname).then((a) => a.length === 0, () => false);
}

export interface PublicOnlyProxy {
  server: string;
  close(): Promise<void>;
}

/**
 * A local proxy for all browser traffic that only connects to public addresses. It checks the address
 * it then connects to, so redirects, sockets, workers and DNS names that point inwards are all covered.
 */
export async function startPublicOnlyProxy(isAllowed?: (address: string) => boolean): Promise<PublicOnlyProxy> {
  const sockets = new Set<Socket>();
  const track = (socket: Socket): Socket => {
    sockets.add(socket);
    return socket.on('error', () => socket.destroy()).once('close', () => sockets.delete(socket));
  };
  const open = async (hostname: string, port: number): Promise<Socket> => {
    const addresses = await publicAddresses(hostname, isAllowed);
    const [first] = addresses;
    if (!first) throw new Error('private address');
    // Pin the connection to the addresses just checked, so a second DNS answer cannot differ.
    const pinned: LookupFunction = (_host, options, done) =>
      options.all ? done(null, addresses) : done(null, first.address, first.family);
    const socket = track(connect({ host: hostname.replace(/^\[|\]$/g, ''), port, lookup: pinned }));
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve).once('error', reject).once('close', () => reject(new Error('closed')));
    });
    return socket;
  };

  const server = http.createServer(async (req, res) => {
    const url = URL.parse(req.url ?? '');
    try {
      if (url?.protocol !== 'http:') throw new Error('not a proxy request');
      const socket = await open(url.hostname, Number(url.port || 80));
      const headers = { ...req.headers };
      delete headers['proxy-connection'];
      delete headers['proxy-authorization'];
      const upstream = http.request(
        { method: req.method, path: url.pathname + url.search, headers: { ...headers, connection: 'close' }, createConnection: () => socket },
        (reply) => {
          res.writeHead(reply.statusCode ?? 502, reply.statusMessage, reply.rawHeaders);
          reply.on('error', () => res.destroy()).pipe(res);
        },
      );
      upstream.on('error', () => res.destroy());
      res.on('close', () => upstream.destroy());
      req.pipe(upstream);
    } catch {
      req.socket.destroy(); // No response, so the browser reports a failure and not an error page to capture.
    }
  });
  server.on('connection', track);
  server.on('connect', async (req, client: Socket, head: Buffer) => {
    const url = URL.parse(`http://${req.url}`);
    try {
      if (!url) throw new Error('bad host');
      const upstream = await open(url.hostname, Number(url.port || 80));
      upstream.once('close', () => client.destroy());
      client.once('close', () => upstream.destroy());
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.write(head);
      upstream.pipe(client).pipe(upstream);
    } catch {
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    }
  });
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  return {
    server: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        for (const socket of sockets) socket.destroy();
      }),
  };
}

const NETWORK = new Set(['http:', 'https:', 'ws:', 'wss:']);
const LOCAL = new Set(['data:', 'blob:', 'about:']);

function isMainNavigation(request: Request): boolean {
  try {
    return request.isNavigationRequest() && request.frame().parentFrame() === null;
  } catch {
    return true; // Playwright throws while a navigation has no frame yet.
  }
}

export interface RequestRules {
  /** Rejects as soon as something happened that must fail the capture. Never resolves. */
  violated: Promise<never>;
  /** Waits for decisions still being made, then throws if any of them failed the capture. */
  settle(): Promise<void>;
}

/** Applies `allowUrl` and `headers` to every request of the context. */
export async function applyRequestRules(context: BrowserContext, options: ResolvedCapture): Promise<RequestRules> {
  const { allowUrl, headers, target } = options;
  const { promise: violated, reject } = Promise.withResolvers<never>();
  violated.catch(() => {});
  const pending = new Set<Promise<void>>();
  let failure: unknown;
  const fail = (error: unknown): void => {
    failure ??= error;
    reject(error);
  };
  const settle = async (): Promise<void> => {
    while (pending.size) await Promise.all(pending);
    if (failure) throw failure;
  };
  const allowed = async (raw: string): Promise<boolean> => {
    const url = new URL(raw);
    if (LOCAL.has(url.protocol) || !allowUrl) return true;
    if (!NETWORK.has(url.protocol)) return false;
    try {
      return await allowUrl(url);
    } catch (error) {
      fail(error);
      return false;
    }
  };
  if (!allowUrl && !headers) return { violated, settle };

  const origin = 'url' in target ? target.url.origin : undefined;
  await context.route('**/*', async (route, request) => {
    if (!(await allowed(request.url()))) {
      if (isMainNavigation(request)) fail(new BlockedUrlError(request.url(), 'refused by allowUrl'));
      return route.abort('blockedbyclient').catch(() => {});
    }
    const own = headers && new URL(request.url()).origin === origin;
    return route.continue(own ? { headers: { ...request.headers(), ...lowerCaseKeys(headers) } } : {}).catch(() => {});
  });
  if (allowUrl) {
    await context.routeWebSocket(/.*/, async (ws) => {
      if (await allowed(ws.url())) ws.connectToServer();
      else await ws.close();
    });
    // Playwright cannot intercept redirect targets, so those are judged when they are requested.
    context.on('request', (request) => {
      if (!request.redirectedFrom()) return;
      const check = allowed(request.url()).then((ok) => {
        if (!ok) fail(new BlockedUrlError(request.url(), 'redirect target refused by allowUrl'));
      });
      pending.add(check);
      void check.finally(() => pending.delete(check));
    });
  }
  return { violated, settle };
}

const lowerCaseKeys = (headers: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
