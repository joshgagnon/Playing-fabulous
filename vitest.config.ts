import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  plugins:[cloudflareTest(async()=>({
    wrangler:{configPath:'./wrangler.jsonc'},
    miniflare:{bindings:{
      BETTER_AUTH_SECRET:'test-only-unique-secret-not-for-production-92744',
      BETTER_AUTH_URL:'http://localhost:8787',
      WEB_ORIGINS:'https://game.example',
      TEST_MIGRATIONS:await readD1Migrations('./migrations'),
    }},
  }))],
  test:{include:['tests/**/*.test.ts']},
});
