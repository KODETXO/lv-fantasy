/* Single catch-all API for the fantasy site (Vercel Node function).
 * Routes:
 *   POST   /api/auth/{signup,login,logout}
 *   GET    /api/me                       PATCH /api/me { nickname }
 *   GET    /api/teams                    POST /api/teams
 *   PUT    /api/teams/:id                DELETE /api/teams/:id
 *   GET    /api/liga                     (public: real users' teams, nickname only)
 *   GET    /api/leagues                  POST /api/leagues { name }
 *   POST   /api/leagues/join { code }
 *   GET    /api/leagues/:id              POST /api/leagues/:id (salir)
 *   DELETE /api/leagues/:id              (solo el creador)
 */
import { randomUUID, randomInt } from "node:crypto";
import { query, league } from "./_lib/db.js";
import { currentUser, startSession, endSession, hashPassword, verifyPassword } from "./_lib/auth.js";
import { json, readJson, method, normalizeEmail, checkPassword, checkNickname } from "./_lib/http.js";
import {
	ALL_GROUPS_ID, groupById, groupLabel, defaultTeamName, validateSquad, validateTeamName,
} from "./_lib/squads.js";
import { teamScore } from "./_lib/score.js";
import { lockedPlayerIds, marketClosedError } from "./_lib/market.js";
import { fetchLive } from "./_lib/live.js";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function serializeTeam(row) {
	const players = Array.isArray(row.players) ? row.players : JSON.parse(row.players || "[]");
	return {
		id: row.id,
		name: row.name,
		groupId: row.group_id,
		players,
		captain: row.captain || null,
		updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
	};
}

function serializeUser(row) {
	return { id: row.id, email: row.email, nickname: row.nickname || null };
}

function serializeLeague(row, userId) {
	const groupId = row.group_id || ALL_GROUPS_ID;
	const group = groupById(groupId);
	return {
		id: row.id,
		name: row.name,
		code: row.code,
		isOwner: row.owner_id === userId,
		members: Number(row.members == null ? 1 : row.members),
		groupId,
		groupLabel: group ? groupLabel(group) : "Ambos grupos",
	};
}

async function teamsFor(userId) {
	const rows = await query(
		"select * from teams where user_id = $1 order by created_at asc",
		[userId],
	);
	return rows.map(serializeTeam);
}

async function requireUser(req) {
	const user = await currentUser(req);
	if (!user) throw Object.assign(new Error("Inicia sesión para continuar"), { status: 401 });
	return user;
}

/* Public standings: one row per stored team, never an email. */
function toStanding(row, me) {
	const score = teamScore(row);
	const group = groupById(row.group_id);
	return {
		teamId: row.id,
		teamName: row.name,
		groupId: row.group_id,
		groupLabel: group ? groupLabel(group) : row.group_id,
		nickname: row.nickname || "Manager " + String(row.user_id).slice(0, 4).toUpperCase(),
		players: score.players,
		complete: score.complete,
		round: Math.round(score.round * 10) / 10,
		season: Math.round(score.season * 10) / 10,
		isMine: Boolean(me && row.user_id === me.id),
	};
}

function sortStandings(list) {
	return list.sort((a, b) => b.season - a.season || a.teamName.localeCompare(b.teamName, "es"));
}

async function standingsFor(clause, params, me) {
	const rows = await query(
		`select t.id, t.user_id, t.group_id, t.name, t.players, t.captain, u.nickname
		   from teams t join users u on u.id = t.user_id
		   ${clause}
		  order by t.created_at asc
		  limit 500`,
		params,
	);
	return sortStandings(rows.map((row) => toStanding(row, me)));
}

/* Private league: only the team each member chose to enter. */
async function privateStandings(leagueId, groupId, me) {
	const rows = await query(
		`select t.id, t.user_id, t.group_id, t.name, t.players, t.captain, u.nickname
		   from private_league_members m
		   join teams t on t.id = m.team_id
		   join users u on u.id = t.user_id
		  where m.league_id = $1 and ($2 = $3 or t.group_id = $2)
		  order by t.created_at asc
		  limit 500`,
		[leagueId, groupId || ALL_GROUPS_ID, ALL_GROUPS_ID],
	);
	return sortStandings(rows.map((row) => toStanding(row, me)));
}

async function firstTeamId(userId, groupId) {
	const rows = await query(
		`select id from teams
		  where user_id = $1 and ($2 = $3 or group_id = $2)
		  order by created_at asc limit 1`,
		[userId, groupId || ALL_GROUPS_ID, ALL_GROUPS_ID],
	);
	return rows.length ? rows[0].id : null;
}

/* The team a user enters in a league must be one of their own, in its group. */
async function teamFor(userId, requested, groupId) {
	const group = groupId || ALL_GROUPS_ID;
	if (!requested) return firstTeamId(userId, group);
	const rows = await query(
		"select id, group_id from teams where id = $1 and user_id = $2",
		[String(requested), userId],
	);
	if (!rows.length) {
		throw Object.assign(new Error("Ese equipo no es tuyo"), { status: 400 });
	}
	if (group !== ALL_GROUPS_ID && rows[0].group_id !== group) {
		throw Object.assign(new Error("Ese equipo es de otro grupo"), { status: 400 });
	}
	return rows[0].id;
}

async function myTeamIn(leagueId, userId) {
	const rows = await query(
		"select team_id from private_league_members where league_id = $1 and user_id = $2",
		[leagueId, userId],
	);
	return rows.length ? rows[0].team_id : null;
}

function checkLeagueName(value) {
	const name = String(value || "").trim().replace(/\s+/g, " ").slice(0, 40);
	if (name.length < 3) {
		throw Object.assign(new Error("Ponle un nombre a la liga (3 caracteres mínimo)"), { status: 400 });
	}
	return name;
}

async function newLeagueCode() {
	for (let attempt = 0; attempt < 12; attempt++) {
		let code = "";
		for (let i = 0; i < 6; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
		const clash = await query("select 1 from private_leagues where code = $1", [code]);
		if (!clash.length) return code;
	}
	throw Object.assign(new Error("No se pudo generar el código, inténtalo otra vez"), { status: 500 });
}

async function memberCount(leagueId) {
	const rows = await query(
		"select count(*)::int as n from private_league_members where league_id = $1",
		[leagueId],
	);
	return rows[0] ? rows[0].n : 0;
}

async function leagueMembership(leagueRow, userId) {
	if (leagueRow.owner_id === userId) return true;
	const rows = await query(
		"select 1 from private_league_members where league_id = $1 and user_id = $2",
		[leagueRow.id, userId],
	);
	return rows.length > 0;
}

async function createTeam(userId, groupId, name, squad) {
	const group = groupById(groupId);
	if (!group) throw Object.assign(new Error("Elige un grupo válido"), { status: 400 });

	const incoming = (squad && squad.players) || [];
	const check = validateSquad(groupId, incoming, (squad && squad.captain) || null);
	if (check.error) throw Object.assign(new Error(check.error), { status: 400 });
	const blocked = lockedPlayerIds(check.players);
	if (blocked.length) {
		const player = league().playerById.get(blocked[0]);
		throw marketClosedError(player && player.name);
	}

	const id = randomUUID();
	const rows = await query(
		`insert into teams (id, user_id, group_id, name, players, captain)
		 values ($1, $2, $3, $4, $5::jsonb, $6) returning *`,
		[id, userId, groupId, validateTeamName(name, defaultTeamName(group)), JSON.stringify(check.players), check.captain],
	);
	return serializeTeam(rows[0]);
}

async function updateTeam(user, teamId, body) {
	const rows = await query("select * from teams where id = $1 and user_id = $2", [teamId, user.id]);
	const team = rows[0];
	if (!team) throw Object.assign(new Error("Ese equipo no existe"), { status: 404 });

	const check = validateSquad(
		team.group_id,
		Array.isArray(body.players) ? body.players : team.players,
		"captain" in body ? body.captain : team.captain,
	);
	if (check.error) throw Object.assign(new Error(check.error), { status: 400 });
	// Quitar jugadores siempre se puede; solo se bloquean las altas de equipos en juego.
	const added = check.players.filter((id) => !(team.players || []).includes(id));
	const blocked = lockedPlayerIds(added);
	if (blocked.length) {
		const player = league().playerById.get(blocked[0]);
		throw marketClosedError(player && player.name);
	}

	const updated = await query(
		`update teams
		    set name = $3, players = $4::jsonb, captain = $5, updated_at = now()
		  where id = $1 and user_id = $2
		  returning *`,
		[
			teamId,
			user.id,
			body.name === undefined ? team.name : validateTeamName(body.name, team.name),
			JSON.stringify(check.players),
			check.captain,
		],
	);
	return serializeTeam(updated[0] || team);
}

async function handle(req, res) {
	const url = new URL(req.url || "/", "http://localhost");
	const path = url.pathname.replace(/^\/api\/?/, "").replace(/\/+$/, "");
	const parts = path ? path.split("/") : [];

	if (parts[0] === "live") {
		method(req, ["GET"]);
		return json(res, 200, await fetchLive());
	}

	if (parts[0] === "auth") {
		const action = parts[1];

		if (action === "signup") {
			method(req, ["POST"]);
			const body = await readJson(req);
			const email = normalizeEmail(body.email);
			const password = checkPassword(body.password);
			const nickname = checkNickname(body.nickname);
			if (!groupById(body.groupId)) {
				throw Object.assign(new Error("Elige el grupo de tu primer equipo"), { status: 400 });
			}

			const existing = await query("select id from users where email = $1", [email]);
			if (existing.length) {
				throw Object.assign(new Error("Ya existe una cuenta con ese email"), { status: 409 });
			}
			const nicknameTaken = await query("select id from users where lower(nickname) = lower($1)", [nickname]);
			if (nicknameTaken.length) {
				throw Object.assign(new Error("Ese apodo ya está cogido, elige otro"), { status: 409 });
			}

			const id = randomUUID();
			await query(
				"insert into users (id, email, password_hash, nickname) values ($1, $2, $3, $4)",
				[id, email, await hashPassword(password), nickname],
			);

			try {
				const team = await createTeam(id, body.groupId, body.teamName, {
					players: body.players,
					captain: body.captain,
				});
				await startSession(req, res, id);
				return json(res, 201, { user: { id, email, nickname }, teams: [team] });
			} catch (err) {
				await query("delete from users where id = $1", [id]);
				throw err;
			}
		}

		if (action === "login") {
			method(req, ["POST"]);
			const body = await readJson(req);
			const email = normalizeEmail(body.email);
			const password = String(body.password || "");
			const rows = await query("select * from users where email = $1", [email]);
			const user = rows[0];
			if (!user || !(await verifyPassword(password, user.password_hash))) {
				throw Object.assign(new Error("Email o contraseña incorrectos"), { status: 401 });
			}
			await startSession(req, res, user.id);
			return json(res, 200, { user: serializeUser(user), teams: await teamsFor(user.id) });
		}

		if (action === "logout") {
			method(req, ["POST"]);
			await endSession(req, res);
			return json(res, 200, { ok: true });
		}
	}

	if (parts[0] === "me") {
		const m = method(req, ["GET", "PATCH"]);
		const user = await requireUser(req);

		if (m === "PATCH") {
			const body = await readJson(req);
			const nickname = checkNickname(body.nickname);
			const taken = await query(
				"select id from users where lower(nickname) = lower($1) and id <> $2",
				[nickname, user.id],
			);
			if (taken.length) {
				throw Object.assign(new Error("Ese apodo ya está cogido, elige otro"), { status: 409 });
			}
			const rows = await query(
				"update users set nickname = $2 where id = $1 returning *",
				[user.id, nickname],
			);
			return json(res, 200, { user: serializeUser(rows[0]), teams: await teamsFor(user.id) });
		}

		return json(res, 200, { user: serializeUser(user), teams: await teamsFor(user.id) });
	}

	if (parts[0] === "teams") {
		const user = await requireUser(req);

		if (parts.length === 1) {
			const m = method(req, ["GET", "POST"]);
			if (m === "GET") return json(res, 200, { teams: await teamsFor(user.id) });
			const body = await readJson(req);
			const team = await createTeam(user.id, body.groupId, body.teamName, {
				players: body.players,
				captain: body.captain,
			});
			return json(res, 201, { team });
		}

		const teamId = parts[1];
		const m = method(req, ["PUT", "DELETE"]);

		if (m === "PUT") {
			return json(res, 200, { team: await updateTeam(user, teamId, await readJson(req)) });
		}

		const removed = await query(
			"delete from teams where id = $1 and user_id = $2 returning id",
			[teamId, user.id],
		);
		if (!removed.length) throw Object.assign(new Error("Ese equipo no existe"), { status: 404 });
		return json(res, 200, { ok: true });
	}

	if (parts[0] === "liga") {
		method(req, ["GET"]);
		const me = await currentUser(req);
		return json(res, 200, {
			standings: await standingsFor("", [], me),
			nextRound: league().meta.nextRound,
		});
	}

	if (parts[0] === "leagues") {
		const user = await requireUser(req);

		if (parts.length === 1) {
			const m = method(req, ["GET", "POST"]);

			if (m === "GET") {
				const rows = await query(
					`select l.*, (select count(*)::int from private_league_members pm where pm.league_id = l.id) as members
					   from private_leagues l
					  where l.owner_id = $1
					     or exists (select 1 from private_league_members pm where pm.league_id = l.id and pm.user_id = $1)
					  order by l.created_at asc`,
					[user.id],
				);
				return json(res, 200, { leagues: rows.map((row) => serializeLeague(row, user.id)) });
			}

			const body = await readJson(req);
			const name = checkLeagueName(body.name);
			const groupId = body.groupId || ALL_GROUPS_ID;
			const group = groupById(groupId);
			if (!group) throw Object.assign(new Error("Elige un grupo válido para la liga"), { status: 400 });
			const teamId = await teamFor(user.id, body.teamId, groupId);
			const id = randomUUID();
			const code = await newLeagueCode();
			await query(
				"insert into private_leagues (id, name, code, owner_id, group_id) values ($1, $2, $3, $4, $5)",
				[id, name, code, user.id, groupId],
			);
			await query(
				"insert into private_league_members (league_id, user_id, team_id) values ($1, $2, $3) on conflict do nothing",
				[id, user.id, teamId],
			);
			return json(res, 201, {
				league: serializeLeague(
					{ id, name, code, owner_id: user.id, members: 1, group_id: groupId },
					user.id,
				),
				myTeamId: teamId,
			});
		}

		if (parts[1] === "join") {
			method(req, ["POST"]);
			const body = await readJson(req);
			const code = String(body.code || "").trim().toUpperCase();
			if (!/^[A-Z0-9]{4,10}$/.test(code)) {
				throw Object.assign(new Error("Escribe un código de invitación válido"), { status: 400 });
			}
			const rows = await query("select * from private_leagues where code = $1", [code]);
			const found = rows[0];
			if (!found) throw Object.assign(new Error("No hay ninguna liga con ese código"), { status: 404 });
			const teamId = await teamFor(user.id, body.teamId, found.group_id);
			await query(
				`insert into private_league_members (league_id, user_id, team_id) values ($1, $2, $3)
				 on conflict (league_id, user_id) do update set team_id = coalesce(private_league_members.team_id, excluded.team_id)`,
				[found.id, user.id, teamId],
			);
			return json(res, 200, {
				league: serializeLeague({ ...found, members: await memberCount(found.id) }, user.id),
				myTeamId: await myTeamIn(found.id, user.id),
			});
		}

		const leagueId = parts[1];
		const rows = await query("select * from private_leagues where id = $1", [leagueId]);
		const found = rows[0];
		if (!found) throw Object.assign(new Error("Esa liga no existe"), { status: 404 });

		const member = await leagueMembership(found, user.id);
		const m = method(req, ["GET", "PATCH", "POST", "DELETE"]);

		if (m === "GET") {
			if (!member) throw Object.assign(new Error("No perteneces a esa liga"), { status: 403 });
			return json(res, 200, {
				league: serializeLeague({ ...found, members: await memberCount(found.id) }, user.id),
				myTeamId: await myTeamIn(found.id, user.id),
				standings: await privateStandings(found.id, found.group_id, user),
			});
		}

		if (m === "PATCH") {
			if (!member) throw Object.assign(new Error("No perteneces a esa liga"), { status: 403 });
			const body = await readJson(req);
			const teamId = body.teamId ? await teamFor(user.id, body.teamId, found.group_id) : null;
			await query(
				"update private_league_members set team_id = $3 where league_id = $1 and user_id = $2",
				[found.id, user.id, teamId],
			);
			return json(res, 200, { ok: true, myTeamId: teamId });
		}

		if (m === "POST") {
			if (found.owner_id === user.id) {
				throw Object.assign(new Error("Como creador no puedes salir: borra la liga"), { status: 400 });
			}
			const left = await query(
				"delete from private_league_members where league_id = $1 and user_id = $2 returning user_id",
				[found.id, user.id],
			);
			if (!left.length) throw Object.assign(new Error("No estabas en esa liga"), { status: 404 });
			return json(res, 200, { ok: true });
		}

		if (found.owner_id !== user.id) {
			throw Object.assign(new Error("Solo el creador puede borrar la liga"), { status: 403 });
		}
		await query("delete from private_leagues where id = $1", [found.id]);
		return json(res, 200, { ok: true });
	}

	throw Object.assign(new Error("Ruta no encontrada"), { status: 404 });
}

export default async function handler(req, res) {
	try {
		await handle(req, res);
	} catch (err) {
		const status = err && err.status ? err.status : 500;
		if (status >= 500) console.error("[api]", err);
		if (!res.headersSent) {
			json(res, status, { error: err && err.status ? err.message : "Error del servidor" });
		} else {
			res.end();
		}
	}
}
