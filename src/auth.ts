import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { anonymous, bearer } from 'better-auth/plugins';
import { drizzle } from 'drizzle-orm/d1';
import * as schema from './db/schema';
import type { Env } from './types';

export const origins = (env: Env) => (env.WEB_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean);
export function makeAuth(env: Env) {
  if (!env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32 || env.BETTER_AUTH_SECRET.startsWith('REPLACE_')) {
    throw new Error('BETTER_AUTH_SECRET missing or invalid');
  }
  const base = new URL(env.BETTER_AUTH_URL);
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost','127.0.0.1'].includes(base.hostname))) {
    throw new Error('BETTER_AUTH_URL must use HTTPS outside localhost');
  }
  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: base.origin,
    database: drizzleAdapter(drizzle(env.DB, { schema }), { provider: 'sqlite', schema }),
    trustedOrigins: origins(env),
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
    rateLimit: { enabled: false }, // Cloudflare rate limit bindings, enforced before auth.
    plugins: [anonymous(), bearer({ requireSignature: true })],
  });
}
