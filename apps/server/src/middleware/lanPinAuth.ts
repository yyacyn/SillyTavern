import crypto from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { prisma } from '../db/client';

const PIN_CONFIG_KEY = 'lan_pin_hash';
const COOKIE_NAME = 'st_lan_auth';

function isLoopback(hostOrIp: string | undefined): boolean {
  if (!hostOrIp) return false;
  const clean = hostOrIp.replace(/^::ffff:/, '').split(':')[0].trim();
  return clean === '127.0.0.1' || clean === '::1' || clean === 'localhost';
}

export function hashPin(pin: string): string {
  return crypto.createHash('sha256').update(`silliertavern:${pin}`).digest('hex');
}

export async function getLanPinHash(): Promise<string | null> {
  const row = await prisma.appConfig.findUnique({ where: { key: PIN_CONFIG_KEY } });
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.valueJson);
    return typeof parsed?.hash === 'string' && parsed.hash.length > 0 ? parsed.hash : null;
  } catch {
    return null;
  }
}

export async function setLanPin(pin: string | null): Promise<void> {
  if (!pin || !pin.trim()) {
    await prisma.appConfig.deleteMany({ where: { key: PIN_CONFIG_KEY } });
    return;
  }
  const hash = hashPin(pin.trim());
  await prisma.appConfig.upsert({
    where: { key: PIN_CONFIG_KEY },
    create: { key: PIN_CONFIG_KEY, valueJson: JSON.stringify({ hash }) },
    update: { valueJson: JSON.stringify({ hash }) },
  });
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export const lanPinMiddleware: MiddlewareHandler = async (c, next) => {
  // Always allow health & unlock routes
  if (c.req.path === '/api/health' || c.req.path === '/api/auth/unlock' || c.req.path === '/api/auth/status') {
    return next();
  }

  // Loopback (local PC) is always trusted without PIN
  const host = c.req.header('host');
  const forwardedFor = c.req.header('x-forwarded-for');
  if (!forwardedFor && isLoopback(host)) {
    return next();
  }

  const expectedHash = await getLanPinHash();
  if (!expectedHash) {
    return next();
  }

  const cookieHash = getCookie(c, COOKIE_NAME);
  if (cookieHash && timingSafeEqualStr(cookieHash, expectedHash)) {
    return next();
  }

  const headerPin = c.req.header('x-lan-pin')?.trim();
  if (headerPin && timingSafeEqualStr(hashPin(headerPin), expectedHash)) {
    setCookie(c, COOKIE_NAME, expectedHash, {
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 30,
    });
    return next();
  }

  return c.json({ error: 'LAN PIN required', locked: true }, 401);
};
