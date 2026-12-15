/* Fantasy points for real, stored squads (same rules the site shows). */
import { league } from "./db.js";

function roundFp(player, round) {
	const entry = (player.log || []).find((l) => l.round === round);
	return entry ? entry.fp : player.avgFp || 0;
}

export function squadPoints(players, captain, useRound) {
	const data = league();
	const round = data.meta.nextRound;
	return players.reduce((sum, id) => {
		const player = data.playerById.get(id);
		if (!player) return sum;
		const base = useRound ? roundFp(player, round) : player.avgFp || 0;
		return sum + base * (id === captain ? 2 : 1);
	}, 0);
}

export function teamScore(row) {
	const players = Array.isArray(row.players) ? row.players : JSON.parse(row.players || "[]");
	return {
		players: players.length,
		complete: players.length === league().meta.squadSize,
		round: squadPoints(players, row.captain, true),
		season: squadPoints(players, row.captain, false),
	};
}
