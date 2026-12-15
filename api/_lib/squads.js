/* Squad rules, validated against the same snapshot the site renders. */
import { league } from "./db.js";

export const SQUAD_SIZE = 5;
export const ALL_GROUPS_ID = "ambos";

export function groupById(groupId) {
	if (groupId === ALL_GROUPS_ID) return { id: ALL_GROUPS_ID, name: "Ambos grupos" };
	return league().groups.find((g) => g.id === groupId) || null;
}

export function groupLabel(group) {
	return String(group.name).replace(/-CAD\.MAS\.FED$/i, "").replace(/^GRUPO\s+/i, "Grupo ");
}

export function defaultTeamName() {
	return "Mi quinteto";
}

/* A team may only field players from clubs inside its own group. */
export function validateSquad(groupId, players, captain) {
	const data = league();
	const group = groupById(groupId);
	if (!group) return { error: "Ese grupo no existe" };
	if (!Array.isArray(players)) return { error: "Los jugadores deben ser una lista" };
	if (players.length > SQUAD_SIZE) return { error: `Un quinteto tiene ${SQUAD_SIZE} jugadores como máximo` };

	const ids = [];
	for (const raw of players) {
		const id = typeof raw === "string" ? raw : null;
		if (!id || !data.playerById.has(id)) return { error: "Hay un jugador que no existe" };
		if (ids.includes(id)) return { error: "No puedes repetir el mismo jugador" };
		ids.push(id);
	}

	const perClub = new Map();
	let spent = 0;
	for (const id of ids) {
		const player = data.playerById.get(id);
		if (groupId !== ALL_GROUPS_ID && player.groupId !== groupId) {
			return { error: "Ese jugador no pertenece al grupo del equipo" };
		}
		const club = perClub.get(player.teamId) || 0;
		if (club >= data.meta.maxPerClub) return { error: `Máximo ${data.meta.maxPerClub} jugadores por club` };
		perClub.set(player.teamId, club + 1);
		spent += player.price;
	}
	if (spent > data.meta.budget) return { error: "Te has pasado del presupuesto" };

	if (captain != null && captain !== "" && !ids.includes(captain)) {
		return { error: "El capitán debe estar en el quinteto" };
	}

	return { players: ids, captain: captain || null };
}

export function validateTeamName(value, fallback) {
	const name = String(value || "").trim().replace(/\s+/g, " ").slice(0, 40);
	return name || fallback;
}
