import { z } from 'zod';
export const identifier = z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/);
export const joinBody = z.object({ displayName: z.string().trim().min(1).max(32).regex(/^[^\p{Cc}\p{Cf}<>]+$/u) }).strict();
export const submitBody = z.object({ sessionId: z.string().uuid(), score: z.number().int().min(-1e12).max(1e12) }).strict();
export const slotSchema = z.string().regex(/^[0-4]$/).transform(Number);
export const limitSchema = z.string().regex(/^[1-9][0-9]?$|^100$/).transform(Number);
export const saveBody = z.object({ expectedVersion: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER-1), data: z.json() }).strict();
export const saveText = (data: unknown) => JSON.stringify(data);
export const MAX_SAVE_BYTES = 32768;
