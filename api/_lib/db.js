/* Database access.
 *
 * Production: any Postgres (Neon, Supabase, Tiger Cloud…) via DATABASE_URL.
 * Local dev/tests: embedded PGlite in .data/pglite when DATABASE_URL is unset.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SCHEMA = [
	`create table if not exists users (
		id text primary key,
		email text unique not null,
		password_hash text not null,
		created_at timestamptz not null default now()
	)`,
	`create table if not exists sessions (
		token_hash text primary key,
		user_id text not null references users(id) on delete cascade,
		expires_at timestamptz not null,
		created_at timestamptz not null default now()
	)`,
	`create index if not exists sessions_user_idx on sessions(user_id)`,
	`create table if not exists teams (
		id text primary key,
		user_id text not null references users(id) on delete cascade,
		group_id text not null,
		name text not null,
		players jsonb not null default '[]'::jsonb,
		captain text,
		created_at timestamptz not null default now(),
		updated_at timestamptz not null default now()
	)`,
	`create index if not exists teams_user_idx on teams(user_id)`,
	`alter table users add column if not exists nickname text`,
	`create table if not exists private_leagues (
		id text primary key,
		name text not null,
		code text unique not null,
		owner_id text not null references users(id) on delete cascade,
		created_at timestamptz not null default now()
	)`,
	`create table if not exists private_league_members (
		league_id text not null references private_leagues(id) on delete cascade,
		user_id text not null references users(id) on delete cascade,
		joined_at timestamptz not null default now(),
		primary key (league_id, user_id)
	)`,
	`alter table private_leagues add column if not exists group_id text not null default 'ambos'`,
	`alter table private_league_members add column if not exists team_id text references teams(id) on delete set null`,
	`create index if not exists private_league_members_user_idx on private_league_members(user_id)`,
];

let adapter = null;
let ready = null;

async function createAdapter() {
	const url = process.env.DATABASE_URL;
	if (url) {
		const { default: pg } = await import("pg");
		const needsSsl = /sslmode=(require|verify)/.test(url) || /neon\.tech|supabase|render\.com/.test(url);
		const pool = new pg.Pool({
			connectionString: url,
			max: Number(process.env.PG_POOL_MAX || 3),
			ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
		});
		return {
			kind: "pg",
			query: (sql, params) => pool.query(sql, params),
		};
	}

	if (process.env.VERCEL) {
		throw Object.assign(
			new Error("Las cuentas no están configuradas: falta DATABASE_URL en Vercel"),
			{ status: 503 },
		);
	}

	const { PGlite } = await import("@electric-sql/pglite");
	const dir = process.env.PGLITE_PATH || fileURLToPath(new URL("../../.data/pglite", import.meta.url));
	mkdirSync(dir, { recursive: true });
	const client = new PGlite(dir);
	await client.waitReady;
	return {
		kind: "pglite",
		query: (sql, params) => client.query(sql, params),
	};
}

async function getAdapter() {
	if (!adapter) {
		adapter = await createAdapter();
		ready = (async () => {
			for (const stmt of SCHEMA) await adapter.query(stmt);
		})();
		ready.catch((err) => {
			adapter = null;
			ready = null;
			throw err;
		});
	}
	await ready;
	return adapter;
}

export async function query(sql, params = []) {
	const db = await getAdapter();
	const result = await db.query(sql, params);
	return result.rows || [];
}

/* The league snapshot ships with the functions (see vercel.json includeFiles). */
let snapshot = null;

export function league() {
	if (snapshot) return snapshot;
	const url = new URL("../../data/league.json", import.meta.url);
	const raw = JSON.parse(readFileSync(url, "utf8"));
	snapshot = {
		meta: raw.meta,
		groups: raw.groups,
		teams: raw.teams,
		games: raw.games,
		players: raw.players,
		playerById: new Map(raw.players.map((p) => [p.id, p])),
	};
	return snapshot;
}
