/* Live scores and next schedule from basketbasko.com (Federación Vasca).

 * The ESB endpoints answer base64-encoded JSON. We read the group calendar
 * (scores, live flag, date, time and venue of every match) and merge the
 * federation's live list when there is a match in progress.
 */

const GROUP_ID = "2879";
const GROUP_NAME = "Liga Vasca Cadete Masculina";
const ESB_BASE =
	"https://esb.optimalwayconsulting.com/esf/1/GxgkvuHIaZfnRat0UN9xafd8TyzGDHjN";
const UA =
	"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

function decodePayload(raw) {
	const text = String(raw || "").trim();
	try {
		return JSON.parse(text);
	} catch {
		const decoded = Buffer.from(text, "base64").toString("utf8");
		return JSON.parse(decoded);
	}
}

async function esb(path) {
	const res = await fetch(`${ESB_BASE}/${path.replace(/^\/+/, "")}`, {
		headers: { "User-Agent": UA, Accept: "application/json" },
		cache: "no-store",
		signal: AbortSignal.timeout(9000),
	});
	if (!res.ok) throw new Error(`ESB HTTP ${res.status}`);
	const payload = decodePayload(await res.text());
	if (payload && payload.result === "ERROR") throw new Error(payload.message || "ESB error");
	return payload ? payload.messageData : null;
}

function toInt(value) {
	if (value === null || value === undefined || value === "") return null;
	const n = Number(value);
	return Number.isFinite(n) ? Math.trunc(n) : null;
}

function parseMatchDay(value) {
	const m = String(value || "").match(
		/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/,
	);
	if (!m) return { date: "", time: "" };
	const date = `${m[3]}/${m[2]}/${m[1]}`;
	const time = m[4] ? `${String(m[4]).padStart(2, "0")}:${m[5]}` : "";
	return { date, time };
}

function isRecentDate(dateStr, days) {
	const m = String(dateStr || "").match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
	if (!m) return false;
	const ts = Date.UTC(+m[3], +m[2] - 1, +m[1]);
	const now = new Date();
	const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
	return Math.abs(today - ts) <= days * 864e5;
}

function cleanTeam(raw, score) {
	return {
		id: String(raw.id || ""),
		name: raw.name || "",
		logo: raw.logo || "",
		score,
	};
}

function liveScoreFor(liveMatches, game) {
	const byUuid = liveMatches.find(
		(m) =>
			m &&
			((m.matchCallUuid && m.matchCallUuid === game.uuid) ||
				(String(m.idMatch) && String(m.idMatch) === String(game.id)) ||
				(m.universallyid && m.universallyid === game.universalId)),
	);
	if (!byUuid) return null;
	return {
		match: byUuid,
		home: toInt(byUuid.localScore ?? byUuid.localScoreTeam ?? byUuid.scoreLocal),
		away: toInt(byUuid.visitorScore ?? byUuid.visitorScoreTeam ?? byUuid.scoreVisitor),
		live: Boolean(byUuid.isLive) || String(byUuid.state || "") !== "1",
	};
}

export async function fetchLive() {
	let gamesDoc;
	let liveMatches = [];
	try {
		const [games, live] = await Promise.all([
			esb(`FCBQWeb/getAllGamesByGrupWithMatchRecords/${GROUP_ID}`),
			esb("Match/getAllMatchInLiveVisibleWeb").catch(() => []),
		]);
		gamesDoc = games;
		liveMatches = Array.isArray(live) ? live : [];
	} catch {
		throw Object.assign(new Error("No se pudo consultar el marcador en directo"), { status: 502 });
	}

	const rounds = (gamesDoc && gamesDoc.rounds) || {};
	const entries = [];
	for (const roundKey of Object.keys(rounds).sort((a, b) => Number(a) - Number(b))) {
		const round = rounds[roundKey];
		const matches = round.matches || {};
		for (const matchKey of Object.keys(matches)) {
			const m = matches[matchKey];
			const roundNum = Number(roundKey);
			const localId = String(m.idLocalTeam || "");
			const awayId = String(m.idVisitorTeam || "");
			if (!localId || !awayId) continue;
			const { date, time } = parseMatchDay(m.matchDay);
			const state = String(m.state || "0");
			const home = toInt(m.localScore);
			const away = toInt(m.visitorScore);
			const liveInfo = liveScoreFor(liveMatches, {
				uuid: m.matchCallUuid || "",
				id: m.idMatch || matchKey,
				universalId: m.universallyid || "",
			});
			const isLive = Boolean(m.isLive) || Boolean(liveInfo && liveInfo.live);
			const finalScore = state === "1" && home !== null && away !== null;
			let status;
			if (isLive && !finalScore) status = "live";
			else if (finalScore) status = "final";
			else status = "pending";
			const homeScore = liveInfo && liveInfo.home !== null ? liveInfo.home : home;
			const awayScore = liveInfo && liveInfo.away !== null ? liveInfo.away : away;
			entries.push({
				id: m.idMatch || matchKey,
				round: roundNum,
				status,
				date,
				time,
				venue: String(m.nameField || "").replace(/\s+/g, " ").trim(),
				local: cleanTeam(
					{ id: localId, name: m.nameLocalTeam || "", logo: m.logoLocal || "" },
					status === "pending" ? null : homeScore,
				),
				away: cleanTeam(
					{ id: awayId, name: m.nameVisitorTeam || "", logo: m.logoVisitant || "" },
					status === "pending" ? null : awayScore,
				),
				group: GROUP_NAME,
				groupId: GROUP_ID,
				badge: status === "live" ? "En directo" : "",
			});
		}
	}

	const pending = entries.filter((e) => e.status === "pending");
	const nextPendingRound = pending.length
		? Math.min(...pending.map((e) => e.round))
		: null;
	for (const entry of pending) {
		if (nextPendingRound != null && entry.round < nextPendingRound) entry.status = "postponed";
	}

	const finalRounds = entries.filter((e) => e.status === "final").map((e) => e.round);
	const lastFinalRound = finalRounds.length ? Math.max(...finalRounds) : 0;

	// Keep the list small: live matches, the next pending round (including
	// postponed games from earlier rounds) and the latest finals so that the
	// site can move a just-finished match to «Últimos resultados» at once.
	const selected = entries.filter((e) => {
		if (e.status === "live") return true;
		if (e.status === "pending") return e.round === nextPendingRound;
		if (e.status === "postponed") return true;
		if (e.status === "final") return e.round >= lastFinalRound - 1 || isRecentDate(e.date, 4);
		return false;
	});

	const order = { live: 0, pending: 1, postponed: 2, final: 3 };
	selected.sort((a, b) => {
		const byStatus = (order[a.status] ?? 9) - (order[b.status] ?? 9);
		if (byStatus) return byStatus;
		return `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`, "es");
	});

	return {
		updatedAt: new Date().toISOString(),
		matches: selected,
	};
}
