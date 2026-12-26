import type { Context } from 'hono';
import type { z } from 'zod';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from './types';

export class ApiError extends Error {
  constructor(public status: 400|401|403|404|409|413|415|422|429|503, public code: string, message: string) { super(message); }
}
export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new ApiError(400,'invalid_request','Request does not match the expected format.');
  return result.data;
}
export async function json<T>(c: Context<AppEnv>, schema: z.ZodType<T>): Promise<T> {
  if (!/^application\/json(?:\s*;|$)/i.test(c.req.header('Content-Type') ?? '')) throw new ApiError(415,'unsupported_media_type','Use application/json.');
  let value: unknown;
  try { value = await c.req.json(); } catch { throw new ApiError(400,'invalid_json','Malformed JSON.'); }
  // Bound parsing work and recursive schema validation even for deeply nested JSON.
  const stack: [unknown,number][]=[[value,0]];
  let nodes=0;
  while(stack.length) {
    const [item,depth]=stack.pop()!;
    if (++nodes>20000 || depth>40) throw new ApiError(400,'json_too_complex','JSON exceeds complexity limits.');
    if (item!==null && typeof item==='object') for (const child of Object.values(item)) stack.push([child,depth+1]);
  }
  return parse(schema,value);
}
export function handleError(err: Error, c: Context<AppEnv>) {
  if (err instanceof ApiError) {
    if (err.status === 429) c.header('Retry-After','60');
    return c.json({error:{code:err.code,message:err.message}},err.status);
  }
  if (err instanceof HTTPException && err.status === 413) return c.json({error:{code:'body_too_large',message:'Request too large.'}},413);
  // Avoid logs containing tokens, payloads, emails or SQL values.
  console.error('Unhandled API error', err.name);
  return c.json({error:{code:'internal_error',message:'Unexpected server error.'}},500);
}
