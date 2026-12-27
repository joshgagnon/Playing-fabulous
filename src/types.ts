export interface Limiter { limit(input: {key: string}): Promise<{success: boolean}> }
export interface Env {
  DB: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  WEB_ORIGINS?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  RESEND_API_KEY?: string;
  MAGIC_LINK_FROM?: string;
  AUTH_LIMIT: Limiter;
  API_LIMIT: Limiter;
  WRITE_LIMIT: Limiter;
}
export type AppEnv = { Bindings: Env; Variables: {userId: string} };
