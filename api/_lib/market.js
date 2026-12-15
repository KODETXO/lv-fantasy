/* Per-team market deadline: a player is locked once their team's match starts. */
import { league } from "./db.js";

const MADRID_TZ = "Europe/Madrid";

function madridOffset(date) {
	const parts = {};
	new Intl.DateTimeFormat("en-US", {
		timeZone: MADRID_TZ,
		hourCycle: "h23",
		year: "numeric", month: "2-digit", day: "2-digit",
		hour: "2-digit", minute: "2-digit", second: "2-digit",
	}).formatToParts(date).forEach((part) => { parts[part.type] = part.value; });
	const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
	return asUtc - date.getTime();
}

/* dd/mm/yyyy (+ hh:mm opcional) en horario peninsular → epoch ms. */
function kickoffMs(dateStr, timeStr) {
	const m = String(dateStr || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
	if (!m) return null;
	const t = String(timeStr || "").match(/^(\d{1,2}):(\d{2})/);
	const guess = Date.UTC(+m[3], +m[2] - 1, +m[1], t ? +t[1] : 0, t ? +t[2] : 0);
	return guess - madridOffset(new Date(guess));
}

/* Team ids whose first pending match has already started. */
export function lockedTeams(now = Date.now()) {
	const data = league();
	const earliest = new Map();
	for (const game of data.games || []) {
		if (game.played) continue;
		const ts = kickoffMs(game.date || game.calendarDate, game.time);
		if (ts == null) continue;
		for (const team of [game.local, game.visitante]) {
			if (!team || !team.id) continue;
			const prev = earliest.get(team.id);
			if (prev == null || ts < prev) earliest.set(team.id, ts);
		}
	}
	const locked = new Set();
	for (const [id, ts] of earliest) {
		if (ts <= now) locked.add(id);
	}
	return locked;
}

/* Overall deadline (first pending match), kept for the countdown/API info. */
export function marketLock() {
	const data = league();
	let first = null;
	for (const game of data.games || []) {
		if (game.played) continue;
		const ts = kickoffMs(game.date || game.calendarDate, game.time);
		if (ts != null && (first == null || ts < first)) first = ts;
	}
	return {
		locked: first != null && Date.now() >= first,
		round: data.meta.nextRound,
		closesAt: first == null ? null : new Date(first),
	};
}

/* Only the players whose own team has started are blocked. */
export function lockedPlayerIds(ids) {
	const teams = lockedTeams();
	return (ids || []).filter((id) => {
		const player = league().playerById.get(id);
		return Boolean(player && teams.has(player.teamId));
	});
}

export function marketClosedError(name) {
	const message = name
		? `No puedes fichar a ${name}: su equipo ya está jugando.`
		: "Ese jugador ya está jugando: no puedes ficharlo hasta que acabe la jornada.";
	return Object.assign(new Error(message), { status: 403 });
}
