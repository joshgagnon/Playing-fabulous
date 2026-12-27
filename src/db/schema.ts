import { sqliteTable, text, integer, primaryKey } from 'drizzle-orm/sqlite-core';

const date = (name: string) => integer(name, { mode: 'timestamp_ms' });
export const user = sqliteTable('user', {
  id: text('id').primaryKey(), name: text('name').notNull(),
  email: text('email').notNull().unique(), emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
  image: text('image'), createdAt: date('created_at').notNull(), updatedAt: date('updated_at').notNull(),
  isAnonymous: integer('is_anonymous', { mode: 'boolean' }).default(false),
});
export const session = sqliteTable('session', {
  id: text('id').primaryKey(), expiresAt: date('expires_at').notNull(),
  token: text('token').notNull().unique(), createdAt: date('created_at').notNull(), updatedAt: date('updated_at').notNull(),
  ipAddress: text('ip_address'), userAgent: text('user_agent'),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
});
export const account = sqliteTable('account', {
  id: text('id').primaryKey(), accountId: text('account_id').notNull(), providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'), refreshToken: text('refresh_token'), idToken: text('id_token'),
  accessTokenExpiresAt: date('access_token_expires_at'), refreshTokenExpiresAt: date('refresh_token_expires_at'),
  scope: text('scope'), password: text('password'), createdAt: date('created_at').notNull(), updatedAt: date('updated_at').notNull(),
});
export const verification = sqliteTable('verification', {
  id: text('id').primaryKey(), identifier: text('identifier').notNull(), value: text('value').notNull(),
  expiresAt: date('expires_at').notNull(), createdAt: date('created_at').notNull(), updatedAt: date('updated_at').notNull(),
});
export const game = sqliteTable('game', {
  id: text('id').primaryKey(), name: text('name').notNull(), enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
});
export const leaderboard = sqliteTable('leaderboard', {
  gameId: text('game_id').notNull(), id: text('id').notNull(), name: text('name').notNull(),
  direction: text('direction', { enum: ['asc','desc'] }).notNull(),
  minScore: integer('min_score').notNull(), maxScore: integer('max_score').notNull(),
  minDurationMs: integer('min_duration_ms').notNull(),
  cadence: text('cadence', { enum: ['none','daily'] }).notNull().default('none'),
  parentId: text('parent_id'),
}, t => [primaryKey({columns:[t.gameId,t.id]})]);
export const gamePlayer = sqliteTable('game_player', {
  gameId: text('game_id').notNull(), userId: text('user_id').notNull(),
  publicId: text('public_id').notNull(), displayName: text('display_name').notNull(), createdAt: integer('created_at').notNull(),
}, t => [primaryKey({columns:[t.gameId,t.userId]})]);
// SQL migrations are the source of truth (including triggers, constraints and indexes).

export const scoreSession = sqliteTable('score_session', {
  id:text('id').primaryKey(),gameId:text('game_id').notNull(),boardId:text('board_id').notNull(),userId:text('user_id').notNull(),
  createdAt:integer('created_at').notNull(),expiresAt:integer('expires_at').notNull(),
  submittedAt:integer('submitted_at'),score:integer('score'),
});
export const bestScore = sqliteTable('best_score', {
  gameId:text('game_id').notNull(),boardId:text('board_id').notNull(),userId:text('user_id').notNull(),
  score:integer('score').notNull(),achievedAt:integer('achieved_at').notNull(),
}, t=>[primaryKey({columns:[t.gameId,t.boardId,t.userId]})]);
export const gameSave = sqliteTable('game_save', {
  gameId:text('game_id').notNull(),userId:text('user_id').notNull(),slot:integer('slot').notNull(),
  data:text('data').notNull(),version:integer('version').notNull(),updatedAt:integer('updated_at').notNull(),
},t=>[primaryKey({columns:[t.gameId,t.userId,t.slot]})]);

export const deviceCode = sqliteTable('device_code', {
  id:text('id').primaryKey(),deviceCode:text('device_code').notNull().unique(),userCode:text('user_code').notNull().unique(),
  userId:text('user_id').references(()=>user.id,{onDelete:'cascade'}),expiresAt:date('expires_at').notNull(),
  status:text('status').notNull(),lastPolledAt:date('last_polled_at'),pollingInterval:integer('polling_interval'),
  clientId:text('client_id'),scope:text('scope'),
});
export const guestAccountLink = sqliteTable('guest_account_link',{
  guestUserId:text('guest_user_id').primaryKey(),permanentUserId:text('permanent_user_id').notNull().references(()=>user.id,{onDelete:'cascade'}),
  linkedAt:integer('linked_at').notNull(),
});
