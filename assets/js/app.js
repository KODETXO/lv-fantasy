/* LV Fantasy — LIGA VASCA CADETE MASCULINA
   Static app: reads data/league.json, no backend. */
(function () {
	"use strict";

	const DATA_URL = "data/league.json";
	const STORAGE_KEY = "lv-fantasy-v1";
	const PAGE_SIZE = 20;
	const ALL_GROUPS = "ambos";

	const API_URL = "/api";

	const state = {
		data: null,
		tab: "jornada",
		group: null,
		search: "",
		teamFilter: "",
		sortKey: "avgFp",
		sortDir: -1,
		priceFilter: "",
		fpFilter: "",
		page: 0,
		user: null,
		teams: [],
		authMode: "login",
		authError: "",
		authEmail: "",
		createOpen: false,
		standings: [],
		ligaLoaded: false,
		ligaLoading: false,
		ligaError: "",
		ligaGroup: "",
		leagues: [],
		leagueId: null,
		leagueDetail: null,
		leagueCreateOpen: false,
		leagueJoinOpen: false,
		leagueCreateGroup: "",
		liveMatches: [],
		liveUpdatedAt: null,
		liveLoaded: false,
		liveLoading: false,
		liveError: "",
		modalKind: null,
		modalPlayer: null,
		modalTeam: null,
		modalRound: null,
		modalGame: null,
	};

	let squad = { id: null, name: "Mi quinteto", groupId: null, players: [], captain: null };
	let guestSquad = { id: null, name: "Mi quinteto", groupId: null, players: [], captain: null };

	// ------------------------------------------------------------ helpers
	const $ = (sel, root) => (root || document).querySelector(sel);
	const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

	function esc(str) {
		return String(str == null ? "" : str)
			.replace(/&/g, "&amp;")
			.replace(/</g, "&lt;")
			.replace(/>/g, "&gt;")
			.replace(/"/g, "&quot;");
	}

	function fmt(n, digits) {
		if (n == null || n === "" || Number.isNaN(n)) return "—";
		const d = digits == null ? 1 : digits;
		return Number(n).toLocaleString("es-ES", {
			minimumFractionDigits: d,
			maximumFractionDigits: d,
		});
	}

	// Una sola forma de fecha en todo el sitio: «sáb 5 dic» (y «sáb 5 dic 2026»
	// cuando hace falta el año, como en el pie).
	const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
	const DAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

	function dateParts(value) {
		const m = String(value || "").match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
		if (!m) return null;
		const rawYear = m[3] ? Number(m[3]) : new Date().getFullYear();
		return { d: +m[1], m: +m[2], y: rawYear < 100 ? 2000 + rawYear : rawYear };
	}

	function dateValue(value) {
		const p = dateParts(value);
		return p ? Date.UTC(p.y, p.m - 1, p.d) : 0;
	}

	function fmtDay(value) {
		const p = dateParts(value);
		if (!p) return String(value || "");
		return DAYS[new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()] + " " + p.d + " " + MONTHS[p.m - 1];
	}

	function fmtDayYear(value) {
		const p = dateParts(value);
		return p ? fmtDay(value) + " " + p.y : String(value || "");
	}

	function fmtIso(iso) {
		if (!iso) return "—";
		const date = new Date(iso);
		if (Number.isNaN(date.getTime())) return "—";
		const parts = new Intl.DateTimeFormat("es-ES", {
			timeZone: MADRID_TZ, day: "numeric", month: "short", year: "numeric",
		}).formatToParts(date);
		const get = (type) => (parts.find((p) => p.type === type) || {}).value || "";
		return get("day") + " " + get("month").replace(".", "") + " " + get("year");
	}

	function posBadge(n) {
		return '<span class="pos' + (n === 1 ? " top" : "") + '">' + n + "</span>";
	}

	function fmtMoment(date) {
		if (!date) return "";
		const parts = new Intl.DateTimeFormat("es-ES", {
			timeZone: MADRID_TZ, weekday: "short", day: "numeric", month: "short",
			hour: "2-digit", minute: "2-digit",
		}).formatToParts(date);
		const get = (type) => (parts.find((p) => p.type === type) || {}).value || "";
		return get("weekday") + " " + get("day") + " " + get("month").replace(".", "") + ", " + get("hour") + ":" + get("minute");
	}

	function teamById(id) {
		return (state.data.teams || []).find((t) => t.id === id);
	}

	function logo(team, cls) {
		if (!team || !team.logo) {
			const initials = (team && team.name ? team.name : "?")
				.split(/\s+/).slice(0, 2).map((w) => w[0]).join("");
			return '<span class="logo ' + (cls || "") + ' logo-fallback">' + esc(initials) + "</span>";
		}
		return '<img class="logo ' + (cls || "") + '" src="' + esc(team.logo) + '" alt="" loading="lazy" onerror="this.style.visibility=\'hidden\'">';
	}

	function playerById(id) {
		return state.data.players.find((p) => p.id === id);
	}

	function groupShort(groupId) {
		if (groupId === ALL_GROUPS) return "Ambos grupos";
		const group = (state.data.groups || []).find((g) => g.id === groupId);
		return group ? groupName(group) : "";
	}

	// A team only fields players from its own group (or from both, if mixed).
	function marketTeams() {
		const gid = squad.groupId;
		if (!gid || gid === ALL_GROUPS) return state.data.teams;
		return state.data.teams.filter((t) => t.groupId === gid);
	}

	function marketPlayers() {
		const gid = squad.groupId;
		if (!gid || gid === ALL_GROUPS) return state.data.players;
		return state.data.players.filter((p) => p.groupId === gid);
	}

	function usedCredits() {
		return squad.players.reduce((sum, id) => {
			const p = playerById(id);
			return sum + (p ? p.price : 0);
		}, 0);
	}

	function clubCount(teamId) {
		return squad.players.filter((id) => {
			const p = playerById(id);
			return p && p.teamId === teamId;
		}).length;
	}

	function roundFp(player) {
		if (!player) return 0;
		const entry = player.log && player.log.find((l) => l.round === state.data.meta.nextRound);
		return entry ? entry.fp : player.avgFp || 0;
	}

	// ------------------------------------------------------- mercado/jornada
	const MADRID_TZ = "Europe/Madrid";

	function madridOffset(date) {
		const parts = {};
		new Intl.DateTimeFormat("en-US", {
			timeZone: MADRID_TZ,
			hourCycle: "h23",
			year: "numeric", month: "2-digit", day: "2-digit",
			hour: "2-digit", minute: "2-digit", second: "2-digit",
		}).formatToParts(date).forEach((p) => { parts[p.type] = p.value; });
		const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
		return asUtc - date.getTime();
	}

	// dd/mm/yyyy (+ hora opcional) en horario peninsular.
	function madridDate(dateStr, timeStr) {
		const m = String(dateStr || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
		if (!m) return null;
		const t = String(timeStr || "").match(/^(\d{1,2}):(\d{2})/);
		const guess = Date.UTC(+m[3], +m[2] - 1, +m[1], t ? +t[1] : 0, t ? +t[2] : 0);
		return new Date(guess - madridOffset(new Date(guess)));
	}

	// Cada equipo se bloquea al empezar SU partido; el resto sigue en el mercado.
	let teamLockCache = { at: 0, set: new Set() };

	function lockedTeamSet() {
		if (Date.now() - teamLockCache.at < 10000) return teamLockCache.set;
		const earliest = new Map();
		for (const game of state.data.games) {
			if (game.played) continue;
			const dt = madridDate(game.date || game.calendarDate, game.time);
			if (!dt) continue;
			for (const team of [game.local, game.visitante]) {
				if (!team || !team.id) continue;
				const ts = dt.getTime();
				const prev = earliest.get(team.id);
				if (prev == null || ts < prev) earliest.set(team.id, ts);
			}
		}
		const locked = new Set();
		for (const [id, ts] of earliest) {
			if (ts <= Date.now()) locked.add(id);
		}
		teamLockCache = { at: Date.now(), set: locked };
		return locked;
	}

	function isPlayerLocked(id) {
		const player = playerById(id);
		return Boolean(player && lockedTeamSet().has(player.teamId));
	}

	function marketInfo() {
		const meta = state.data.meta;
		const now = Date.now();
		const scheduled = state.data.games
			.filter((g) => !g.played)
			.map((g) => ({ game: g, at: madridDate(g.date || g.calendarDate, g.time) }))
			.filter((x) => x.at)
			.sort((a, b) => a.at - b.at);
		const first = scheduled[0] || null;
		const next = scheduled.find((x) => x.at.getTime() > now) || first;
		let lockAt = meta.marketClosesAt ? new Date(meta.marketClosesAt) : null;
		if (!lockAt || Number.isNaN(lockAt.getTime())) lockAt = first ? first.at : null;
		const nextAt = next ? next.at : lockAt;
		const closesLabel = fmtMoment(nextAt);
		return {
			round: meta.nextRound,
			targetRound: next ? next.game.round : meta.nextRound,
			targetDate: next ? next.game.date || next.game.calendarDate || "" : "",
			targetTime: next ? next.game.time || "" : "",
			lockAt,
			nextAt,
			closesLabel,
			locked: Boolean(lockAt && now >= lockAt.getTime()),
		};
	}

	function countdownText(target) {
		const ms = target.getTime() - Date.now();
		if (ms <= 0) return "En juego";
		const total = Math.floor(ms / 1000);
		const days = Math.floor(total / 86400);
		const h = Math.floor((total % 86400) / 3600);
		const m = Math.floor((total % 3600) / 60);
		const s = total % 60;
		const clock = [h, m, s].map((n) => String(n).padStart(2, "0")).join(":");
		return (days > 0 ? days + "d " : "") + clock;
	}

	let countdownTimer = null;

	function startCountdown() {
		clearInterval(countdownTimer);
		countdownTimer = null;
		const el = $("#countdownText");
		if (!el) return;
		const info = marketInfo();
		const target = info.nextAt || info.lockAt;
		if (!target) return;
		countdownTimer = setInterval(() => {
			const node = $("#countdownText");
			if (!node) {
				clearInterval(countdownTimer);
				countdownTimer = null;
				return;
			}
			node.textContent = countdownText(target);
		}, 1000);
	}

	function countdownCard() {
		const info = marketInfo();
		const target = info.nextAt || info.lockAt;
		if (!target) return "";
		const complete = squad.players.length === state.data.meta.squadSize;
		return (
			'<section class="countdown' + (info.locked ? " locked" : "") + '">' +
				'<div class="countdown-main">' +
					'<span class="countdown-kicker">Cierre del mercado · J' + (info.targetRound || info.round) + "</span>" +
					'<strong id="countdownText">' + countdownText(target) + "</strong>" +
				"</div>" +
				'<p class="countdown-note">' + (info.locked
					? "Mercado cerrado para los equipos que ya han empezado. Aún puedes fichar jugadores de equipos que no han jugado."
					: "Mercado abierto hasta el <b>" + esc(fmtMoment(info.lockAt || target)) + "</b>.") +
				"</p>" +
				'<button class="btn ' + (complete ? "btn-quiet" : "btn-primary") + '" data-goto="' +
					(complete ? "quinteto" : "jugadores") + '">' +
					(complete ? "Revisar quinteto" : "Ir al mercado") + "</button>" +
			"</section>"
		);
	}

	function marketNotice() {
		const locked = lockedTeamSet();
		if (!locked.size) return "";
		return (
			'<div class="alert"><b>Mercado en juego.</b> Los jugadores de equipos que ya han empezado ' +
			"su partido no se pueden fichar; el resto sigue disponible." +
			' <button class="btn btn-sm btn-ghost" data-goto="jornada">Ver jornada</button></div>'
		);
	}

	function squadPoints(ids, captainId, useRound) {
		return ids.reduce((sum, id) => {
			const p = playerById(id);
			if (!p) return sum;
			const base = useRound ? roundFp(p) : p.avgFp || 0;
			return sum + base * (id === captainId ? 2 : 1);
		}, 0);
	}

	function toast(msg) {
		const el = $("#toast");
		el.textContent = msg;
		el.classList.add("show");
		clearTimeout(toast._t);
		toast._t = setTimeout(() => el.classList.remove("show"), 2200);
	}

	// ------------------------------------------------------------ accounts
	async function api(path, options) {
		const opts = options || {};
		let res;
		try {
			res = await fetch(API_URL + path, {
				method: opts.method || "GET",
				credentials: "same-origin",
				headers: opts.body ? { "Content-Type": "application/json" } : undefined,
				body: opts.body,
			});
		} catch (err) {
			const message = window.location.protocol === "file:"
				? "No hay servidor de cuentas: el sitio está abierto como archivo. Ejecuta «npm run dev» y abre http://localhost:8000."
				: "No se pudo conectar con el servidor de cuentas. Comprueba la conexión o que el sitio se sirve con «npm run dev» (en Vercel, con DATABASE_URL configurada).";
			throw new Error(message);
		}
		let data = null;
		try {
			data = await res.json();
		} catch (err) {
			data = null;
		}
		if (!res.ok) {
			const error = new Error((data && data.error) || "No se pudo conectar con el servidor");
			error.status = res.status;
			throw error;
		}
		return data;
	}

	function cloneSquad(source) {
		return {
			id: source.id || null,
			name: source.name || "Mi quinteto",
			groupId: source.groupId || null,
			players: (source.players || []).slice(),
			captain: source.captain || null,
		};
	}

	function loadGuestSquad() {
		try {
			const raw = localStorage.getItem(STORAGE_KEY);
			const parsed = raw ? JSON.parse(raw) || {} : {};
			const players = (Array.isArray(parsed.players) ? parsed.players : []).filter((id) => playerById(id));
			guestSquad = {
				id: null,
				name: "Mi quinteto",
				groupId: null,
				players: players.slice(0, state.data.meta.squadSize),
				captain: players.includes(parsed.captain) ? parsed.captain : players[0] || null,
			};
		} catch (err) {
			console.warn("No se pudo cargar el equipo guardado", err);
			guestSquad = cloneSquad({});
		}
	}

	let saveTimer = null;

	function saveSquad() {
		if (state.user && squad.id) return queueSave();
		guestSquad = cloneSquad(squad);
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify({
				name: guestSquad.name,
				players: guestSquad.players,
				captain: guestSquad.captain,
			}));
		} catch (err) {
			console.warn("No se pudo guardar el equipo", err);
		}
	}

	function queueSave() {
		clearTimeout(saveTimer);
		saveTimer = setTimeout(pushSquad, 350);
	}

	async function pushSquad() {
		if (!state.user || !squad.id) return;
		try {
			const data = await api("/teams/" + squad.id, {
				method: "PUT",
				body: JSON.stringify({ name: squad.name, players: squad.players, captain: squad.captain }),
			});
			const index = state.teams.findIndex((t) => t.id === data.team.id);
			if (index >= 0) state.teams[index] = data.team;
		} catch (err) {
			toast(err.message);
		}
	}

	async function restoreSession() {
		try {
			applySession(await api("/me"));
			return true;
		} catch (err) {
			if (err.status && err.status !== 401) console.warn("Sesión no disponible", err);
			return false;
		}
	}

	function applySession(data) {
		state.user = data.user || null;
		state.teams = data.teams || [];
		resetLiga();
		if (state.teams.length) {
			selectTeam(state.teams[0].id, true);
		} else {
			squad = cloneSquad({});
		}
	}

	function selectTeam(id, silent) {
		const team = state.teams.find((t) => t.id === id) || state.teams[0];
		if (!team) return;
		squad = {
			id: team.id,
			name: team.name,
			groupId: team.groupId,
			players: (team.players || []).slice(),
			captain: team.captain || null,
		};
		if (!squad.captain && squad.players.length) squad.captain = squad.players[0];
		state.teamFilter = "";
		state.page = 0;
		if (!silent) {
			updateSquadBadge();
			render();
		}
	}

	async function createTeam(groupId, name) {
		const data = await api("/teams", {
			method: "POST",
			body: JSON.stringify({ groupId, teamName: name }),
		});
		state.teams.push(data.team);
		state.createOpen = false;
		selectTeam(data.team.id);
		toast(data.team.name + " creado");
	}

	async function removeTeam(id) {
		if (!window.confirm("¿Borrar este equipo? No se puede deshacer.")) return;
		try {
			await api("/teams/" + encodeURIComponent(id), { method: "DELETE" });
			state.teams = state.teams.filter((t) => t.id !== id);
			if (state.teams.length) {
				selectTeam(state.teams[0].id, true);
			} else {
				squad = cloneSquad({});
				state.teamFilter = "";
				state.page = 0;
			}
			state.createOpen = false;
			state.ligaLoaded = false;
			updateSquadBadge();
			render();
			toast("Equipo borrado");
		} catch (err) {
			toast(err.message);
		}
	}

	async function logout() {
		try {
			await api("/auth/logout", { method: "POST" });
		} catch (err) {
			console.warn(err);
		}
		clearTimeout(saveTimer);
		state.user = null;
		state.teams = [];
		state.createOpen = false;
		resetLiga();
		squad = cloneSquad(guestSquad);
		updateSquadBadge();
		render();
		toast("Sesión cerrada");
	}

	function renderAccount() {
		const el = $("#account");
		if (!el) return;
		if (state.user) {
			const nickname = state.user.nickname || "Sin apodo";
			const initials = nickname.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
			el.innerHTML =
				'<details class="user-menu" id="userMenu"><summary aria-label="Tu cuenta">' +
					'<span class="avatar">' + esc(initials) + "</span>" +
					'<span class="avatar-name">' + esc(nickname) + "</span>" +
				"</summary>" +
				'<div class="menu">' +
					'<button type="button" id="nickBtn">Cambiar apodo</button>' +
					'<button type="button" id="logoutBtn" class="quit">Cerrar sesión</button>' +
				"</div></details>";
		} else {
			el.innerHTML =
				'<button class="btn btn-sm" data-auth="login">Entrar</button>' +
				'<button class="btn btn-sm btn-primary" data-auth="signup">Crear cuenta</button>';
		}
	}

	function openAuth(mode) {
		state.authMode = mode === "signup" ? "signup" : "login";
		state.authError = "";
		state.authEmail = "";
		renderAuthModal();
	}

	function renderAuthModal() {
		const signup = state.authMode === "signup";
		const seed = signup ? guestSeed() : { players: [], captain: null, groupId: null };
		const modes = [["login", "Entrar"], ["signup", "Crear cuenta"]];
		const tabs = modes.map(([mode, label]) =>
			'<button class="chip' + (state.authMode === mode ? " active" : "") + '" data-auth="' + mode + '">' + label + "</button>"
		).join("");

		const groups = groupChoices().map((g, i) => {
			const all = g.id === ALL_GROUPS;
			const clubs = all ? state.data.teams.length : state.data.teams.filter((t) => t.groupId === g.id).length;
			const players = all ? state.data.players.length : state.data.players.filter((p) => p.groupId === g.id).length;
			const checked = seed.groupId ? g.id === seed.groupId : i === 0;
			return (
				'<label class="group-option"><input type="radio" name="groupId" value="' + esc(g.id) + '"' + (checked ? " checked" : "") + ">" +
				"<div><b>" + esc(groupName(g)) + "</b><span>" + clubs + " clubes · " + players + " jugadores en el mercado</span></div></label>"
			);
		}).join("");

		$("#modalBody").innerHTML =
			'<div class="auth-head"><h2 id="modalName">' + (signup ? "Crea tu cuenta" : "Entra en tu cuenta") + "</h2><p>" +
				(signup
					? "Elige el grupo de tu primer equipo, o mezcla los dos grupos. Después podrás crear más equipos."
					: "Tus equipos guardados te esperan.") +
				"</p></div>" +
			'<div class="chips" style="margin-top:14px">' + tabs + "</div>" +
			'<form class="auth-form" id="authForm" data-mode="' + state.authMode + '">' +
				'<div class="field"><label for="authEmail">Email</label><input id="authEmail" name="email" type="email" autocomplete="email" required value="' + esc(state.authEmail) + '"></div>' +
				'<div class="field"><label for="authPassword">Contraseña</label><input id="authPassword" name="password" type="password" minlength="8" required autocomplete="' + (signup ? "new-password" : "current-password") + '"></div>' +
				(signup
					? '<div class="field"><label for="authNickname">Apodo</label><input id="authNickname" name="nickname" minlength="3" maxlength="20" required autocomplete="nickname" placeholder="Cómo te verán los demás"></div>'
					: "") +
				(signup
					? seed.groupId
						? '<div class="alert ok" style="margin:0">Tu quinteto de invitado (' + seed.players.length +
							" jugadores) se guardará completo en tu primer equipo · <b>" + esc(groupShort(seed.groupId)) + "</b></div>"
						: '<fieldset class="group-picker"><legend>¿En qué grupo quieres tu primer equipo?</legend>' + groups + "</fieldset>"
					: "") +
				'<div class="form-error" id="authError">' + esc(state.authError) + "</div>" +
				'<button class="btn btn-primary" type="submit" id="authSubmit">' + (signup ? "Crear cuenta y equipo" : "Entrar") + "</button>" +
			"</form>" +
			'<p class="auth-note">' +
				(signup
					? seed.groupId
						? "Tu quinteto de invitado se guarda automáticamente con la cuenta."
						: "Tu quinteto de invitado se copia a tu primer equipo si sus jugadores son de ese grupo."
					: "¿No tienes cuenta? Cambia a «Crear cuenta».") +
				"</p>";

		$("#playerModal").classList.add("open");
		$("#playerModal").setAttribute("aria-hidden", "false");
		const email = $("#authEmail");
		if (email && !state.authEmail) email.focus();
	}

	// El quinteto de invitado se guarda tal cual: su grupo sale de los jugadores
	// ("ambos" si mezcla los dos grupos).
	function guestSeed() {
		if (state.user) return { players: [], captain: null, groupId: null };
		const players = squad.players.filter((id) => playerById(id));
		const groups = new Set(players.map((id) => playerById(id).groupId));
		return {
			players,
			captain: players.includes(squad.captain) ? squad.captain : players[0] || null,
			groupId: players.length ? (groups.size === 1 ? playerById(players[0]).groupId : ALL_GROUPS) : null,
		};
	}

	function clearGuestSquad() {
		guestSquad = cloneSquad({});
		try {
			localStorage.removeItem(STORAGE_KEY);
		} catch (err) {
			console.warn("No se pudo borrar el quinteto de invitado", err);
		}
	}

	async function submitAuth(form) {
		const data = new FormData(form);
		const mode = form.dataset.mode;
		const email = String(data.get("email") || "").trim();
		const password = String(data.get("password") || "");
		const nickname = String(data.get("nickname") || "").trim();
		const button = form.querySelector("#authSubmit");
		state.authError = "";
		state.authEmail = email;
		if (button) {
			button.disabled = true;
			button.textContent = "Un momento…";
		}
		try {
			if (mode === "signup") {
				const seed = guestSeed();
				const allowedPlayers = seed.players.filter((id) => !isPlayerLocked(id));
				const dropped = seed.players.length - allowedPlayers.length;
				const captain = allowedPlayers.includes(seed.captain) ? seed.captain : allowedPlayers[0] || null;
				const groupId = seed.groupId || String(data.get("groupId") || "");
				if (!groupId) throw new Error("Elige el grupo de tu primer equipo");
				const payload = await api("/auth/signup", {
					method: "POST",
					body: JSON.stringify({
						email, password, nickname, groupId,
						players: allowedPlayers,
						captain,
					}),
				});
				applySession(payload);
				closeModal();
				if (allowedPlayers.length) clearGuestSquad();
				updateSquadBadge();
				toast(dropped
					? "Cuenta creada. " + dropped + (dropped === 1 ? " jugador ya estaba jugando" : " jugadores ya estaban jugando") + " y no se guardó"
					: allowedPlayers.length ? "Cuenta creada. Tu quinteto se ha guardado" : "Cuenta creada. ¡A fichar!");
				go("quinteto");
			} else {
				const payload = await api("/auth/login", {
					method: "POST",
					body: JSON.stringify({ email, password }),
				});
				applySession(payload);
				closeModal();
				updateSquadBadge();
				toast("Bienvenido de nuevo");
				go("quinteto");
			}
		} catch (err) {
			state.authError = err.message;
			renderAuthModal();
		}
	}

	function bestCaptain() {
		return squad.players
			.map((id) => playerById(id))
			.filter(Boolean)
			.sort((a, b) => b.avgFp - a.avgFp)[0]?.id || null;
	}

	function addPlayer(id) {
		const p = playerById(id);
		if (!p) return;
		if (isPlayerLocked(id)) {
			toast("Ese equipo ya está jugando: no puedes ficharlo");
			return;
		}
		if (state.user && !squad.id) {
			toast("Crea un equipo antes de fichar jugadores");
			return;
		}
		if (squad.groupId && squad.groupId !== ALL_GROUPS && p.groupId !== squad.groupId) return toast("Ese jugador es de otro grupo");
		const meta = state.data.meta;
		if (squad.players.includes(id)) return toast("Ese jugador ya está en tu quinteto");
		if (squad.players.length >= meta.squadSize) return toast("Tu quinteto ya está completo");
		if (clubCount(p.teamId) >= meta.maxPerClub) return toast("Máximo 2 jugadores por club");
		if (usedCredits() + p.price > meta.budget) return toast("No te queda presupuesto para ese fichaje");

		squad.players.push(id);
		if (!squad.captain) squad.captain = id;
		saveSquad();
		toast(squad.players.length === meta.squadSize
			? "Quinteto completo · elige tu capitán"
			: p.name + " fichado" + (state.user ? "" : " · sin cuenta no se guardará"));
		updateSquadBadge();
		render();
	}

	function removePlayer(id) {
		squad.players = squad.players.filter((x) => x !== id);
		if (squad.captain === id) squad.captain = bestCaptain();
		saveSquad();
		updateSquadBadge();
		render();
	}

	function toggleCaptain(id) {
		squad.captain = squad.captain === id ? null : id;
		saveSquad();
		render();
	}

	function updateSquadBadge() {
		$("#squadCount").textContent = squad.players.length + "/" + state.data.meta.squadSize;
	}

	// ------------------------------------------------------------ shared UI
	function groupName(group) {
		return group.name.replace(/-CAD\.MAS\.FED$/i, "").replace(/^GRUPO\s+/i, "Grupo ");
	}

	// Con un solo grupo no se ofrece la opción mixta «Ambos grupos».
	function groupChoices() {
		const choices = state.data.groups.slice();
		if (choices.length > 1) choices.push({ id: ALL_GROUPS, name: "Ambos grupos" });
		return choices;
	}

const ICON_CLIPBOARD =
		'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4.5h6v3H9zM8.5 11h7M8.5 15h5"/></svg>';
	const ICON_BARS =
		'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 19v-6M12 19V5M18 19v-9"/></svg>';

	function gameRow(game, played, defaultDate, nextRound) {
		const home = game.local;
		const away = game.visitante;
		const round = nextRound == null ? state.data.meta.nextRound : nextRound;
		const postponed = (!game.played && game.round < round) || game.postponed;
		const homeScore = game.homeScore;
		const awayScore = game.awayScore;
		const decided = game.played && homeScore != null && awayScore != null && homeScore !== awayScore;
		const homeCls = "fixture-team" + (decided ? (homeScore > awayScore ? " winner" : " loser") : "");
		const awayCls = "fixture-team away" + (decided ? (awayScore > homeScore ? " winner" : " loser") : "");
		const rawDate = game.date || defaultDate || "";
		const time = (game.time || "").slice(0, 5);
		const datePill = rawDate
			? (game.played ? esc(rawDate.slice(0, 10)) + (time ? " " + esc(time) : "") : esc(fmtDay(rawDate)))
			: "J" + game.round;
		const tags = [
			game.live ? '<span class="tag tag-live">Final</span>' : "",
			postponed ? '<span class="tag tag-apt">Aplazado · J' + game.round + "</span>" : "",
		].filter(Boolean).join("");
		const side = (team, sideClass, extraCls, scoreValue) =>
			'<div class="fixture-team ' + sideClass + extraCls + '">' +
				'<span class="fixture-logo" data-club="' + esc(team.id) + '" title="Ver estadísticas del equipo">' + logo(team) + "</span>" +
				'<div class="fixture-team-info">' +
					'<span class="fixture-name" data-club="' + esc(team.id) + '" title="Ver estadísticas del equipo">' + esc(team.name) + "</span>" +
					(game.played && scoreValue != null ? '<b class="fixture-score">' + scoreValue + "</b>" : "") +
				"</div></div>";
		const center = game.played
			? '<div class="fixture-actions" aria-hidden="true">' +
				'<span class="fixture-icon">' + ICON_CLIPBOARD + "</span>" +
				'<span class="fixture-icon">' + ICON_BARS + "</span></div>"
			: '<div class="fixture-kickoff"' + (time ? "" : ' title="Hora sin confirmar"') + "><b>" +
				esc(time || "s/h") + "</b><small>vs</small></div>";
		return (
			'<div class="fixture" data-game="' + esc(game.id) + '" title="Ver estadísticas del partido">' +
				'<div class="fixture-top">' +
					'<span class="fixture-date">' + datePill + "</span>" +
					(game.venue ? '<span class="fixture-venue">' + esc(game.venue) + "</span>" : "") +
					(tags ? '<span class="fixture-tags">' + tags + "</span>" : "") +
				"</div>" +
				'<div class="fixture-main">' +
					side(home, "local", homeCls.replace("fixture-team", ""), homeScore) +
					center +
					side(away, "away", awayCls.replace("fixture-team away", ""), awayScore) +
				"</div>" +
				"</div>"
		);
	}

	function gamesForRound(round, groupId) {
		return state.data.games.filter((g) => g.round === round && (!groupId || g.groupId === groupId));
	}

	function todayValue() {
		const now = new Date();
		return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
	}

	// Próxima jornada de un grupo: la más cercana que todavía tenga partidos por
	// jugar. Los partidos de jornadas anteriores sin jugar no la retienen (van a
	// «Aplazados pendientes»), así la jornada avanza en cuanto termina la anterior.
	function nextRoundFor(groupId) {
		const done = new Set(liveFinalGames().map((g) => g.id));
		const pending = state.data.games.filter((g) =>
			!g.played && !done.has(g.id) && (!groupId || g.groupId === groupId));
		if (!pending.length) return null;
		const today = todayValue();
		const ahead = pending.filter((g) => dateValue(g.date) >= today);
		const pool = ahead.length ? ahead : pending;
		return pool.reduce((min, g) => (g.round < min ? g.round : min), pool[0].round);
	}

	function groupCard(group, round, played, defaultDate, pendingOnly, excludeIds) {
		const games = gamesForRound(round, group.id).filter((g) =>
			!pendingOnly || (!g.played && !(excludeIds && excludeIds.has(g.id))));
		const body = games.length
			? games.map((g) => gameRow(g, played, defaultDate)).join("")
			: '<div class="empty"><div class="big">🏀</div><p>' +
				(pendingOnly ? "Sin partidos pendientes en esta jornada." : "Sin partidos en esta jornada.") + "</p></div>";
		return (
			'<section class="card">' +
				'<div class="card-head"><h3>' + esc(groupName(group)) + '</h3><span class="tag">' +
					(played ? "J" + round : "J" + round) + "</span></div>" +
				'<div class="card-body">' + body + "</div>" +
			"</section>"
		);
	}

	// ------------------------------------------------------------ views
	function myStanding() {
		const rows = state.standings || [];
		const index = rows.findIndex((r) => r.isMine);
		return index >= 0 ? { row: rows[index], position: index + 1 } : null;
	}

	function renderHero() {
		const meta = state.data.meta;
		const mine = myStanding();
		const hasSquad = squad.players.length > 0;
		const points = hasSquad ? squadPoints(squad.players, squad.captain, false) : null;
		const info = marketInfo();
		return (
			'<section class="hero">' +
				'<span class="hero-kicker">Liga fantasy · Euskadi · Temporada ' + esc(meta.season) + "</span>" +
				"<h1>Liga Vasca Cadete Masculina</h1>" +
				'<div class="hero-stats">' +
					'<div class="hero-stat"><b>' + (mine ? mine.position + "º" : "—") +
						"</b><span>Tu posición</span></div>" +
					'<div class="hero-stat' + (points != null ? " accent" : "") + '"><b>' + (points != null ? fmt(points) : "—") +
						"</b><span>Tus puntos</span></div>" +
					'<div class="hero-stat"><b style="font-size:17px">' + esc(info.lockAt ? fmtMoment(info.lockAt) : "—") +
						"</b><span>Cierre de mercado</span></div>" +
					'<div class="hero-stat"><b>J' + nextRoundOverall() + "</b><span>Próxima jornada</span></div>" +
				"</div>" +
			"</section>"
		);
	}

	function viewJornada() {
		const meta = state.data.meta;
		if (state.user && !state.ligaLoaded && !state.ligaLoading) {
			loadLiga().then(() => {
				if (state.tab === "jornada") render();
			});
		}
		// El marcador de la federación adelanta los resultados: en cuanto un
		// partido termina en LIVE entra en «Últimos resultados».
		if (!state.liveLoaded && !state.liveLoading) {
			loadLive(true).then(() => {
				if (state.tab === "jornada") render();
			});
		}
		const lastPlayed = Math.max.apply(null, state.data.games.filter((g) => g.played).map((g) => g.round));
		const top = state.data.players.slice().sort((a, b) => b.fp - a.fp).slice(0, 5);
		const topRows = top.map((p, i) => {
			const team = { name: p.team, logo: (teamById(p.teamId) || {}).logo };
			return (
				"<tr>" +
					"<td>" + posBadge(i + 1) + "</td>" +
					'<td class="left"><div class="player-cell" data-player="' + esc(p.id) + '">' + logo(team, "sm") +
						'<div><span class="name">' + esc(p.name) + '</span><span class="sub">' + esc(p.team) + "</span></div></div></td>" +
					'<td class="num-strong">' + p.pts + "</td>" +
					'<td class="price">' + p.price + "</td>" +
					'<td class="pts-strong">' + fmt(p.fp) + "</td>" +
				"</tr>"
			);
		}).join("");

		// Cada grupo avanza a su propia jornada pendiente.
		const liveResults = liveFinalGames();
		const liveIds = new Set(liveResults.map((g) => g.id));
		const groupNext = {};
		state.data.groups.forEach((g) => { groupNext[g.id] = nextRoundFor(g.id); });
		const nextRounds = state.data.groups.map((g) => groupNext[g.id]).filter((r) => r != null);
		const nextRound = nextRounds.length ? Math.min.apply(null, nextRounds) : meta.nextRound;
		const roundLabel = Array.from(new Set(nextRounds)).sort((a, b) => a - b)
			.map((r) => "J" + r).join(" · ") || "J" + nextRound;
		const nextDate = (state.data.games.find((g) =>
			g.round === nextRound && !g.played && !liveIds.has(g.id)) || {}).date || "";

		const postponed = state.data.games
			.filter((g) => {
				const nr = groupNext[g.groupId];
				return !g.played && !liveIds.has(g.id) && nr != null && g.round < nr;
			})
			.slice()
			.sort((a, b) => String(a.date || "").localeCompare(String(b.date || ""), "es"));
		const postponedHtml = postponed.length
			? '<div class="section-head"><h2>Aplazados pendientes</h2><span class="sub">Partidos de jornadas anteriores aún sin jugar</span></div>' +
				'<div class="grid-2">' +
				state.data.groups.map((g) => {
					const list = postponed.filter((x) => x.groupId === g.id);
					if (!list.length) return "";
					return '<section class="card"><div class="card-head"><h3>' + esc(groupName(g)) +
						'</h3><span class="tag tag-apt">Aplazado</span></div>' +
						'<div class="card-body">' + list.map((x) => gameRow(x, false, undefined, groupNext[g.id])).join("") + "</div></section>";
				}).join("") +
				"</div>"
			: "";

		// Últimos resultados = la última jornada jugada + los aplazados que ya se
		// han jugado + los partidos de jornadas anteriores que se han jugado en
		// estas mismas fechas + los que acaban de terminar en LIVE (se adelantan
		// aquí en cuanto la federación los da por finales).
		const lastRoundStart = state.data.games
			.filter((g) => g.round === lastPlayed)
			.reduce((min, g) => { const v = dateValue(g.date); return v && (!min || v < min) ? v : min; }, 0);
		const recentGames = state.data.games
			.filter((g) => g.played && (g.round === lastPlayed || g.postponed ||
				(lastRoundStart && dateValue(g.date) >= lastRoundStart)))
			.concat(liveResults)
			.sort((a, b) => dateValue(b.date) - dateValue(a.date) || b.round - a.round);
		const resultsRound = Math.max.apply(null, [lastPlayed].concat(liveResults.map((g) => g.round)));
		const resultsDate = (recentGames.find((g) => g.round === resultsRound) || {}).date || "";

		return (
			renderHero() +
			countdownCard() +
			postponedHtml +
			'<div class="section-head"><h2>Próxima jornada</h2>' +
				'<span class="sub">' + roundLabel + (nextDate ? " · " + esc(fmtDay(nextDate)) : "") + "</span></div>" +
			'<div class="grid-2">' +
				state.data.groups.map((g) => {
					const round = groupNext[g.id] != null ? groupNext[g.id] : nextRound;
					const first = state.data.games.find((x) =>
						x.groupId === g.id && x.round === round && !x.played && !liveIds.has(x.id));
					return groupCard(g, round, false, first ? first.date : "", true, liveIds);
				}).join("") +
			"</div>" +

			'<div class="section-head"><h2>Últimos resultados</h2>' +
				'<span class="sub">J' + resultsRound + (resultsDate ? " · " + esc(fmtDay(resultsDate)) : "") +
				(recentGames.some((g) => g.postponed) ? " · incluye aplazados" : "") +
				(liveResults.length ? " · en directo" : "") + "</span></div>" +
			'<div class="grid-2">' +
				state.data.groups.map((g) => {
					const list = recentGames.filter((x) => x.groupId === g.id);
					if (!list.length) return "";
					const round = Math.max.apply(null, list.map((x) => x.round));
					return '<section class="card"><div class="card-head"><h3>' + esc(groupName(g)) +
						'</h3><span class="tag">J' + round + '</span></div>' +
						'<div class="card-body">' + list.map((x) => gameRow(x, true, "")).join("") + "</div></section>";
				}).join("") +
			"</div>" +

			'<div class="section-head"><h2>Top fantasy de la temporada</h2>' +
				'<span class="sub">FP total acumulado</span></div>' +
			'<div class="card"><div class="card-body tight"><div class="table-wrap"><table class="data">' +
				"<thead><tr><th>#</th><th class='left'>Jugador</th><th title='Puntos anotados'>PTS</th><th>Precio</th><th>FP total</th></tr></thead>" +
				"<tbody>" + topRows + "</tbody></table></div></div></div>" +

			'<details class="explain"><summary>¿Cómo se puntúa?</summary>' +
				'<div class="rules">' +
					'<span class="rule">Punto anotado <b>+1</b></span>' +
					'<span class="rule">Triple <b>+1</b></span>' +
					'<span class="rule">Tiro libre <b>+0,5</b></span>' +
					'<span class="rule">Falta personal <b>−1</b></span>' +
					'<span class="rule">Capitán <b>×2</b></span>' +
				"</div>" +
			"</details>"
		);
	}

	// ------------------------------------------------------------ live
	async function loadLive(silent) {
		if (state.liveLoading) return;
		state.liveLoading = true;
		if (!silent) state.liveError = "";
		try {
			const data = await api("/live");
			state.liveMatches = Array.isArray(data.matches) ? data.matches : [];
			applyLiveSchedule();
			state.liveUpdatedAt = data.updatedAt || new Date().toISOString();
			state.liveError = "";
		} catch (err) {
			state.liveError = err.message;
		}
		state.liveLoading = false;
		state.liveLoaded = true;
	}

	function liveTime(value) {
		if (!value) return "";
		const date = new Date(value);
		return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString("es-ES", {
			hour: "2-digit", minute: "2-digit", second: "2-digit",
		});
	}

	function liveGroupName(name) {
		return String(name || "").replace(/-CAD\.MAS\.FED$/i, "").replace(/^GRUPO\s+/i, "Grupo ");
	}

	function normName(value) {
		return String(value || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
	}

	function nextRoundOverall() {
		const rounds = state.data.groups.map((g) => nextRoundFor(g.id)).filter((r) => r != null);
		return rounds.length ? Math.min.apply(null, rounds) : state.data.meta.nextRound;
	}

	// «Dom 13/12 12:30» → «13/12/2026»: la fecha real en la que se jugó.
	function liveDate(value) {
		const m = String(value || "").match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/);
		if (!m) return "";
		const rawYear = m[3] ? Number(m[3]) : new Date().getFullYear();
		return Number(m[1]) + "/" + Number(m[2]) + "/" + (rawYear < 100 ? 2000 + rawYear : rawYear);
	}

	// Partidos que ya han terminado en el marcador de la federación pero que la
	// instantánea todavía no recoge como jugados. Se adelantan a «Últimos
	// resultados» con el marcador real, sin esperar al workflow.
	// El marcador de la federación no trae el id del calendario: se empareja por
	// los nombres de los dos equipos (y se prefiere el partido aún sin jugar).
	function dataGameForLive(match) {
		if (!match || !match.local || !match.away) return null;
		const home = normName(match.local.name);
		const away = normName(match.away.name);
		const pool = state.data.games.filter((g) => g.local && g.visitante &&
			normName(g.local.name) === home && normName(g.visitante.name) === away);
		return pool.find((g) => !g.played) || pool[0] || null;
	}

	function liveFinalGames() {
		const out = [];
		for (const match of state.liveMatches || []) {
			if (match.status !== "final") continue;
			if (match.local.score == null || match.away.score == null) continue;
			const game = dataGameForLive(match);
			if (!game || game.played) continue;
			out.push(Object.assign({}, game, {
				played: true,
				live: true,
				homeScore: match.local.score,
				awayScore: match.away.score,
				date: liveDate(match.date) || game.date,
			}));
		}
		return out;
	}

	function liveSignature() {
		return (state.liveMatches || []).map((m) =>
			[m.status, m.local && m.local.name, m.local && m.local.score,
				m.away && m.away.name, m.away && m.away.score,
				m.date || "", m.time || "", m.venue || ""].join(":")
		).join("|");
	}

	// La jornada de la federación trae la fecha, la hora y el campo reales de
	// los próximos partidos. Se vuelcan en el calendario para que «Jornadas», la
	// portada y el cierre del mercado no esperen a la siguiente actualización.
	function applyLiveSchedule() {
		for (const match of state.liveMatches || []) {
			if (match.status !== "pending" && match.status !== "postponed") continue;
			const game = dataGameForLive(match);
			if (!game || game.played) continue;
			const date = liveDate(match.date);
			if (date) game.date = date;
			const time = (match.time || "").slice(0, 5);
			if (time) game.time = time;
			if (match.venue) game.venue = match.venue;
			if (match.status === "postponed") game.postponed = true;
		}
	}

	// La federación manda escudo en el marcador: si no llega, se usa el del club local.
	function liveSide(side) {
		const known = (state.data.teams || []).find((t) => normName(t.name) === normName(side.name));
		const remote = /^https?:\/\//.test(side.logo || "") ? side.logo : "";
		return { name: side.name, logo: (known && known.logo) || remote };
	}

	function liveMatchCard(match) {
		const isLive = match.status === "live";
		const isFinal = match.status === "final";
		const isPending = !isLive && !isFinal;
		const status = isLive ? (match.badge || "En directo")
			: isFinal ? "Final"
				: match.status === "postponed" ? "Aplazado" : "Próximo";
		const time = (match.time || "").slice(0, 5);
		const team = (side, other) => {
			let score = "";
			if (isLive || isFinal) {
				const value = side.score != null ? String(side.score) : "–";
				const winner = isFinal && side.score != null && other.score != null
					? side.score > other.score ? " winner" : side.score < other.score ? " loser" : ""
					: "";
				score = '<b class="' + winner.trim() + '">' + value + "</b>";
			}
			return (
				'<div class="live-team"><div>' + logo(liveSide(side), "sm") +
				"<span>" + esc(side.name) + "</span></div>" + score + "</div>"
			);
		};
		const game = dataGameForLive(match);
		return (
			'<article class="live-match' + (isLive ? " is-live" : isFinal ? " is-final" : "") + '"' +
				(game ? ' data-game="' + esc(game.id) + '" title="Ver ficha del partido"' : "") + ">" +
				'<div class="live-match-top">' +
					'<span class="live-group">' + esc(liveGroupName(match.group)) + "</span>" +
					'<span class="live-badge">' + (isLive ? "<i></i>" : "") + esc(status) + "</span>" +
				"</div>" +
				(isPending
					? '<div class="live-kickoff"><b>' + esc(match.status === "postponed" ? "Aplazado" : time || "—") +
						'</b><span>' + esc(fmtDay(match.date || "")) + (match.status === "postponed" ? "" : " · hora de inicio") + "</span></div>"
					: "") +
				team(match.local, match.away) + team(match.away, match.local) +
				'<div class="live-match-foot"><span>' +
					esc(fmtDay(match.date || "")) + (isFinal && match.time ? " · " + esc(time) : "") +
					"</span>" +
					(match.venue ? "<span>" + esc(match.venue) + "</span>" : "") + "</div>" +
				"</article>"
		);
	}

	function viewLive() {
		if (!state.liveLoaded && !state.liveLoading) {
			loadLive().then(() => {
				if (state.tab === "live") render();
			});
		}
		const order = { live: 0, pending: 1, postponed: 2 };
		// Los partidos terminados no se quedan aquí: pasan a «Últimos resultados».
		const matches = (state.liveMatches || []).filter((m) => m.status !== "final").sort((a, b) => {
			const byStatus = (order[a.status] == null ? 9 : order[a.status]) - (order[b.status] == null ? 9 : order[b.status]);
			if (byStatus) return byStatus;
			const byDate = String(a.date || "").localeCompare(String(b.date || ""), "es");
			return a.status === "final" ? -byDate : byDate;
		});
		const liveCount = matches.filter((m) => m.status === "live").length;
		const updated = liveTime(state.liveUpdatedAt);
		const body = state.liveError
			? '<div class="alert">' + esc(state.liveError) +
				' <button class="btn btn-sm btn-ghost" data-live-refresh>Reintentar</button></div>'
			: !state.liveLoaded
				? '<div class="empty"><div class="big">📡</div><p>Cargando el marcador…</p></div>'
				: matches.length
					? '<div class="live-grid">' + matches.map(liveMatchCard).join("") + "</div>"
					: '<div class="empty"><div class="big">🏀</div><p>No hay partidos en directo ahora mismo.</p>' +
						'<p class="dim">Los partidos terminados pasan a «Últimos resultados». Este marcador se actualiza cada 30 segundos.</p></div>';
		return (
			'<div class="section-head"><h2>LIVE</h2><span class="sub">' +
				(liveCount ? liveCount + (liveCount === 1 ? " partido en directo" : " partidos en directo") : "Marcador de la federación") +
				(updated ? " · " + updated : "") + "</span></div>" +
			'<div class="live-toolbar"><span class="live-pulse' + (liveCount ? " on" : "") + '"></span> ' +
				(liveCount ? "En directo" : "Sin partidos en directo") + " · se actualiza cada 30 s" +
				'<button class="btn btn-sm btn-ghost" data-live-refresh' + (state.liveLoading ? " disabled" : "") + ">" +
				(state.liveLoading ? "Actualizando…" : "Actualizar ahora") + "</button></div>" +
			body
		);
	}

	let liveTimer = null;

	function startLiveTimer() {
		clearInterval(liveTimer);
		liveTimer = null;
		if (state.tab !== "live" && state.tab !== "jornada") return;
		liveTimer = setInterval(async () => {
			if ((state.tab !== "live" && state.tab !== "jornada") || state.liveLoading) return;
			const before = liveSignature();
			await loadLive(true);
			if (state.tab !== "live" && state.tab !== "jornada") return;
			// En «jornada» solo se repinta cuando cambia algún resultado.
			if (state.tab === "live" || liveSignature() !== before) render();
		}, 30000);
	}

	function teamForm(teamId, limit) {
		return state.data.games
			.filter((g) => g.played && (g.local.id === teamId || g.visitante.id === teamId))
			.sort((a, b) => a.round - b.round)
			.map((g) => {
				const home = g.local.id === teamId;
				const mine = home ? g.homeScore : g.awayScore;
				const theirs = home ? g.awayScore : g.homeScore;
				return mine > theirs ? "V" : "D";
			})
			.slice(-(limit || 5));
	}

	function viewClasificacion() {
		const groups = state.data.groups;
		if (!state.group) state.group = groups[0].id;
		const group = groups.find((g) => g.id === state.group) || groups[0];

		const chips = groups.map((g) =>
			'<button class="chip' + (g.id === group.id ? " active" : "") + '" data-group="' + g.id + '">' +
			esc(groupName(g)) + "</button>"
		).join("");

		const rows = group.standings.map((row) => {
			const team = { name: row.name, logo: (teamById(row.teamId) || {}).logo };
			const pct = row.played ? Math.round((row.won / row.played) * 100) : 0;
			const diff = row.diff > 0 ? "+" + row.diff : String(row.diff);
			const form = teamForm(row.teamId).map((r) =>
				'<span class="form-chip ' + (r === "V" ? "win" : "loss") + '" title="' + (r === "V" ? "Victoria" : "Derrota") + '">' + r + "</span>"
			).join("");
			return (
				'<tr' + (row.pos === 1 ? ' class="lead-row"' : "") + ">" +
					"<td>" + posBadge(row.pos) + "</td>" +
					'<td class="left"><div class="team-cell club-link" data-club="' + esc(row.teamId) + '" title="Ver estadísticas del equipo">' + logo(team, "sm") +
						'<div><span class="name">' + esc(row.name) + "</span>" +
						'<span class="sub"><span class="win-bar"><i style="width:' + pct + '%"></i></span></span></div></div></td>' +
					'<td class="j">' + row.played + "</td><td class=\"j\">" + row.won + "</td><td class=\"j\">" + row.lost + "</td>" +
					'<td class="dim">' + row.for + "</td><td class=\"dim\">" + row.against + "</td>" +
					'<td class="' + (row.diff >= 0 ? "positive" : "negative") + '">' + diff + "</td>" +
					'<td class="pts-strong">' + row.points + "</td>" +
					'<td><span class="form-list">' + (form || '<span class="dim">—</span>') + "</span></td>" +
				"</tr>"
			);
		}).join("");

		return (
			'<div class="section-head"><h2>Clasificación</h2><span class="sub">Temporada regular · ' + esc(groupName(group)) + "</span></div>" +
			'<div class="chips" style="margin-bottom:16px">' + chips + "</div>" +
			'<div class="card"><div class="card-body tight"><div class="table-wrap"><table class="data standings">' +
				"<thead><tr><th>#</th><th class='left'>Equipo</th>" +
					'<th title="Partidos jugados">J</th>' +
					'<th title="Partidos ganados">G</th>' +
					'<th title="Partidos perdidos">P</th>' +
					'<th title="Puntos a favor (anotados)">PF</th>' +
					'<th title="Puntos en contra (recibidos)">PC</th>' +
					'<th title="Diferencia de puntos: PF − PC">DIF</th>' +
					'<th title="Puntos de clasificación: victoria 2, derrota 1">PTS</th>' +
					'<th title="Últimos 5 resultados">Racha</th>' +
				"</tr></thead>" +
				"<tbody>" + rows + "</tbody></table></div></div></div>" +
			'<div class="legend"><span><i class="swatch"></i>Líder del grupo</span>' +
				"<span>A igualdad de puntos se respeta el orden oficial de la federación: no se reordena por DIF.</span></div>" +
			'<div class="source-note">Victoria = 2 puntos · Derrota = 1 punto</div>'
		);
	}

	function filteredPlayers() {
		const q = state.search.trim().toLowerCase();
		const price = state.priceFilter ? state.priceFilter.split("-").map(Number) : null;
		const minFp = Number(state.fpFilter || 0);
		let list = marketPlayers().filter((p) => {
			if (state.teamFilter && p.teamId !== state.teamFilter) return false;
			if (price && (p.price < price[0] || p.price > price[1])) return false;
			if (minFp && (p.avgFp || 0) < minFp) return false;
			if (!q) return true;
			return (p.name + " " + p.team).toLowerCase().includes(q);
		});
		const key = state.sortKey;
		list.sort((a, b) => {
			let va, vb;
			if (key === "name") {
				va = a.name.toLowerCase();
				vb = b.name.toLowerCase();
			} else {
				va = a[key] != null ? a[key] : 0;
				vb = b[key] != null ? b[key] : 0;
			}
			if (va < vb) return -1 * state.sortDir;
			if (va > vb) return 1 * state.sortDir;
			return 0;
		});
		return list;
	}

	// Avisos de cuenta/equipo antes de fichar.
	function squadNotice() {
		if (!state.user) {
			return (
				'<div class="alert">No has iniciado sesión: tu equipo <b>no se guardará en ninguna cuenta</b>, ' +
				"solo en este navegador, y no competirá en la liga. " +
				'<button class="btn btn-sm btn-primary" data-auth="signup">Crear cuenta</button> ' +
				'<button class="btn btn-sm btn-ghost" data-auth="login">Entrar</button></div>'
			);
		}
		if (!squad.id) {
			return (
				'<div class="alert">Sin equipo no puedes fichar jugadores. Crea uno primero en «Mi quinteto». ' +
				'<button class="btn btn-sm btn-primary" data-goto="quinteto">Crear equipo</button></div>'
			);
		}
		return "";
	}

	function sortHead(key, label, title, cls) {
		const active = state.sortKey === key;
		const arrow = active ? (state.sortDir === 1 ? "▲" : "▼") : "";
		return '<th' + (cls ? ' class="' + cls + '"' : "") + (title ? ' title="' + esc(title) + '"' : "") + ">" +
			'<button class="sort-btn" data-sort="' + key + '">' + label +
			'<span class="arrow">' + arrow + "</span></button></th>";
	}

	function viewJugadores() {
		const list = filteredPlayers();
		const locked = lockedTeamSet();
		const canFichar = !state.user || !!squad.id;
		const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
		if (state.page >= pages) state.page = 0;
		const slice = list.slice(state.page * PAGE_SIZE, state.page * PAGE_SIZE + PAGE_SIZE);

		const teamOptions = ['<option value="">Todos los equipos</option>']
			.concat(marketTeams().slice().sort((a, b) => a.name.localeCompare(b.name)).map((t) =>
				'<option value="' + t.id + '"' + (state.teamFilter === t.id ? " selected" : "") + ">" + esc(t.name) + "</option>"
			)).join("");

		const sortOpts = [
			["avgFp", "FP/partido"],
			["fp", "FP total"],
			["avgPts", "Media de puntos"],
			["pts", "Puntos totales"],
			["t3", "Triples"],
			["price", "Precio"],
			["gp", "Partidos jugados"],
		].map(([v, label]) => '<option value="' + v + '"' + (state.sortKey === v ? " selected" : "") + ">" + label + "</option>").join("");

		const priceOpts = [
			["", "Cualquier precio"],
			["0-8", "Hasta 8 cr"],
			["9-12", "9–12 cr"],
			["13-18", "13–18 cr"],
			["19-99", "Más de 18 cr"],
		].map(([v, label]) => '<option value="' + v + '"' + (state.priceFilter === v ? " selected" : "") + ">" + label + "</option>").join("");

		const fpOpts = [
			["", "Cualquier rendimiento"],
			["10", "FP/partido ≥ 10"],
			["15", "FP/partido ≥ 15"],
			["20", "FP/partido ≥ 20"],
		].map(([v, label]) => '<option value="' + v + '"' + (state.fpFilter === v ? " selected" : "") + ">" + label + "</option>").join("");

		const rows = slice.map((p) => {
			const team = { name: p.team, logo: (teamById(p.teamId) || {}).logo };
			const inSquad = squad.players.includes(p.id);
			const teamLocked = locked.has(p.teamId);
			const addLabel = inSquad ? "En tu equipo" : teamLocked ? "Ya está jugando" : canFichar ? "Fichar" : "Sin equipo";
			return (
				"<tr>" +
					'<td class="left"><div class="player-cell" data-player="' + esc(p.id) + '">' +
						logo(team, "sm") +
						'<div><span class="name">' + esc(p.name) + '</span>' +
						'<span class="sub">' + esc(p.team) + " · <span class='dorsal'>#" + p.dorsal + "</span></span></div></div></td>" +
					'<td>' + p.gp + "</td>" +
					'<td>' + p.pts + "</td>" +
					'<td>' + p.t3 + "</td>" +
					'<td class="num-strong">' + fmt(p.avgPts) + "</td>" +
					'<td class="pts-strong">' + fmt(p.avgFp) + "</td>" +
					'<td class="price">' + p.price + "</td>" +
					'<td><button class="btn btn-sm ' + (inSquad || !canFichar || teamLocked ? "btn-ghost" : "btn-add") + '" data-add="' + esc(p.id) + '"' +
						(inSquad || !canFichar || teamLocked ? " disabled" : "") + ">" + addLabel + "</button></td>" +
				"</tr>"
			);
		}).join("");

		return (
			'<div class="section-head"><h2>Mercado de jugadores</h2><span class="sub">' + list.length + " jugadores</span></div>" +
			marketNotice() +
			squadNotice() +
			'<div class="toolbar">' +
				'<input class="search" id="searchInput" type="search" placeholder="Buscar jugador o equipo…" value="' + esc(state.search) + '">' +
				'<select class="search" id="teamFilter">' + teamOptions + "</select>" +
				'<select class="search" id="priceFilter">' + priceOpts + "</select>" +
				'<select class="search" id="fpFilter">' + fpOpts + "</select>" +
				'<select class="search" id="sortSelect">' + sortOpts + "</select>" +
			"</div>" +
			'<details class="explain"><summary>Qué significa cada columna</summary><div class="rules">' +
				'<span class="rule"><b>PJ</b> partidos jugados</span>' +
				'<span class="rule"><b>PTS</b> puntos anotados</span>' +
				'<span class="rule"><b>T3</b> triples</span>' +
				'<span class="rule"><b>Media</b> puntos por partido</span>' +
				'<span class="rule"><b>FP/partido</b> fantasy medio</span>' +
				'<span class="rule"><b>cr</b> créditos de precio</span>' +
			"</div></details>" +
			(list.length === 0
				? '<div class="empty"><div class="big">🔎</div><p>No hay jugadores que encajen con la búsqueda.</p></div>'
				: '<div class="card"><div class="card-body tight"><div class="table-wrap scroll"><table class="data">' +
					"<thead><tr>" +
						sortHead("name", "Jugador", "Nombre del jugador", "left") +
						sortHead("gp", "PJ", "Partidos jugados") +
						sortHead("pts", "PTS", "Puntos anotados") +
						sortHead("t3", "T3", "Triples anotados") +
						sortHead("avgPts", "Media", "Puntos por partido") +
						sortHead("avgFp", "FP/partido", "Puntos fantasy por partido") +
						sortHead("price", "Precio", "Precio en créditos") +
						"<th></th></tr></thead>" +
					"<tbody>" + rows + "</tbody></table></div>" +
					(list.length > PAGE_SIZE
						? '<div class="pager" style="padding:0 14px 14px"><span>Página ' + (state.page + 1) + " de " + pages + "</span>" +
							'<span><button class="btn btn-sm" data-page="-1"' + (state.page === 0 ? " disabled" : "") + ">Anterior</button> " +
							'<button class="btn btn-sm" data-page="1"' + (state.page >= pages - 1 ? " disabled" : "") + ">Siguiente</button></span></div>"
						: "") +
					"</div></div>")
		);
	}

	function createTeamForm() {
		const choices = groupChoices();
		const used = new Set(state.teams.map((t) => t.groupId));
		const target = choices.find((g) => !used.has(g.id)) || choices[0];
		const options = choices.map((g) =>
			'<option value="' + esc(g.id) + '"' + (g.id === target.id ? " selected" : "") + ">" +
			esc(groupName(g)) + (used.has(g.id) ? " (ya tienes uno)" : "") + "</option>"
		).join("");
		return (
			'<form class="team-create" id="createTeamForm">' +
				'<div class="row">' +
					'<div class="field" style="flex:1 1 190px"><label for="newTeamGroup">Grupo</label>' +
						'<select id="newTeamGroup" name="groupId">' + options + "</select></div>" +
					'<div class="field" style="flex:1 1 190px"><label for="newTeamName">Nombre del equipo</label>' +
						'<input id="newTeamName" name="teamName" required minlength="2" maxlength="40" placeholder="Ej. Los Tigres del barrio"></div>' +
				"</div>" +
				'<div class="row"><button class="btn btn-primary btn-sm" type="submit">Crear equipo</button>' +
					'<button class="btn btn-sm btn-ghost" type="button" id="cancelCreate">Cancelar</button></div>' +
			"</form>"
		);
	}

	function teamBar() {
		if (!state.user) {
			return (
				'<div class="account-cta"><div><b>Sin cuenta tu equipo no se guardará</b>' +
				"<span>Ahora mismo solo vive en este navegador. Crea una cuenta para guardarlo, tener varios equipos y competir en la liga.</span></div>" +
				'<button class="btn btn-primary btn-sm" data-auth="signup">Crear cuenta</button></div>'
			);
		}

		const chips = state.teams.map((t) =>
			'<button class="chip' + (t.id === squad.id ? " active" : "") + '" data-team="' + esc(t.id) + '">' +
			esc(t.name) + ' <span class="dim">· ' + esc(groupShort(t.groupId)) + "</span></button>"
		).join("");

		return (
			'<div class="team-bar"><span class="label">Mis equipos</span>' + chips +
			'<button class="btn btn-sm btn-quiet" data-create-team>+ Nuevo equipo</button>' +
			(squad.id
				? '<span class="danger-zone"><button class="btn btn-sm btn-danger" data-delete-team="' + esc(squad.id) + '">Borrar equipo</button></span>'
				: "") +
			"</div>" +
			(state.createOpen ? createTeamForm() : "")
		);
	}

	function viewQuinteto() {
		const meta = state.data.meta;
		if (state.user && !state.teams.length) {
			return (
				'<div class="section-head"><h2>Mi quinteto</h2><span class="sub">J' + meta.nextRound + " · " + esc(fmtDay((gamesForRound(meta.nextRound)[0] || {}).date || "")) + "</span></div>" +
				teamBar() +
				'<div class="empty"><div class="big">🏀</div>' +
					"<p><b>Sin equipo no puedes fichar jugadores.</b></p>" +
					'<p class="dim" style="margin-top:6px">Crea tu primer equipo con «+ Nuevo equipo» y elige su grupo.</p></div>'
			);
		}
		if (state.user && !state.ligaLoaded && !state.ligaLoading) {
			loadLiga().then(() => {
				if (state.tab === "quinteto") render();
			});
		}
		const used = usedCredits();
		const remaining = meta.budget - used;
		const pct = Math.min(100, (used / meta.budget) * 100);
		const complete = squad.players.length === meta.squadSize;
		const projected = squadPoints(squad.players, squad.captain, true);
		const mine = myStanding();
		const info = marketInfo();
		const countdownTarget = info.nextAt || info.lockAt;

		const slots = [];
		for (let i = 0; i < meta.squadSize; i++) {
			const id = squad.players[i];
			if (!id) {
				slots.push(
					'<div class="slot" data-pick="1">' +
						'<span class="plus">+</span><span class="slot-label">Elegir jugador</span>' +
					"</div>"
				);
				continue;
			}
			const p = playerById(id);
			const team = { name: p.team, logo: (teamById(p.teamId) || {}).logo };
			const isCap = squad.captain === id;
			slots.push(
				'<div class="slot filled">' +
					'<button class="captain' + (isCap ? " on" : "") + '" data-captain="' + esc(id) + '" title="' +
						(isCap ? "Quitar capitán" : "Hacer capitán") + ' (puntúa ×2)">' + (isCap ? "★" : "☆") + "</button>" +
					'<button class="remove" data-remove="' + esc(id) + '" aria-label="Quitar">&times;</button>' +
					logo(team, "lg") +
					'<span class="p-name">' + esc(p.name) + "</span>" +
					'<span class="p-team">' + esc(p.team) + "</span>" +
					'<span class="p-fp">' + fmt(roundFp(p)) + " <small>FP</small></span>" +
					(isCap ? '<em class="x2">×2</em>' : "") +
					'<span class="p-price">' + p.price + " cr</span>" +
				"</div>"
			);
		}

		const budgetState = remaining < 0 ? " over" : remaining <= 5 ? " near" : "";

		return (
			'<div class="section-head"><h2>Mi quinteto</h2><span class="sub">J' + meta.nextRound + " · " + esc(fmtDay((gamesForRound(meta.nextRound)[0] || {}).date || "")) + "</span></div>" +
			teamBar() +
			marketNotice() +
			'<div class="market-pill' + (info.locked ? " locked" : "") + '">' +
				(info.locked
					? "Mercado cerrado para los equipos que ya han jugado"
					: countdownTarget
						? 'Mercado abierto · cierra en <b id="countdownText">' + countdownText(countdownTarget) + "</b>"
						: "Mercado abierto") +
				"</div>" +
			'<div class="budget-bar' + budgetState + '">' +
				'<div class="budget-num">' + fmt(used, 0) + "/" + meta.budget + "<small>créditos</small></div>" +
				'<div class="budget-track"><i style="width:' + pct + '%"></i></div>' +
				'<div class="source-note" style="margin:0">' + (remaining < 0 ? "Te has pasado por " + Math.abs(remaining) : "Te quedan " + remaining) + " cr</div>" +
			"</div>" +
			'<div class="source-note">Mercado: ' + esc(squad.groupId ? groupShort(squad.groupId) : "todos los clubes") + "</div>" +
			'<div class="court"><div class="court-lines" aria-hidden="true"></div><div class="slots">' + slots.join("") + "</div></div>" +
			(complete ? "" : '<p class="source-note">Te faltan ' + (meta.squadSize - squad.players.length) + " jugadores. Pulsa una plaza vacía para ir al mercado.</p>") +
			'<div class="lineup-summary">' +
				'<div class="summary-box"><span>Puntos proyectados</span><b>' + fmt(projected) + "</b></div>" +
				'<div class="summary-box"><span>Tu posición en la liga</span><b>' + (mine ? mine.position + "º" : "—") + "</b></div>" +
				'<div class="summary-box"><span>Capitán ×2</span><b style="font-size:19px">' + esc(squad.captain && playerById(squad.captain) ? playerById(squad.captain).name : "—") + "</b></div>" +
			"</div>" +
			'<div class="rules">' +
				'<span class="rule">' + meta.squadSize + " jugadores</span>" +
				'<span class="rule">Máx. <b>' + meta.maxPerClub + "</b> por club</span>" +
				'<span class="rule">Presupuesto <b>' + meta.budget + "</b></span>" +
				'<span class="rule">Capitán <b>×2</b></span>' +
			"</div>" +
			'<div class="toolbar" style="margin-top:18px">' +
				'<button class="btn btn-danger" id="clearSquad"' + (squad.players.length ? "" : " disabled") + ">Vaciar quinteto</button>" +
			"</div>"
		);
	}

	// ------------------------------------------------------------ ligas
	function resetLiga() {
		state.standings = [];
		state.ligaLoaded = false;
		state.ligaError = "";
		state.leagues = [];
		state.leagueId = null;
		state.leagueDetail = null;
		state.leagueCreateOpen = false;
		state.leagueJoinOpen = false;
		state.leagueCreateGroup = "";
	}

	async function loadLiga() {
		if (state.ligaLoading) return;
		state.ligaLoading = true;
		state.ligaError = "";
		try {
			const data = await api("/liga");
			state.standings = Array.isArray(data.standings) ? data.standings : [];
		} catch (err) {
			state.ligaError = err.message;
			state.standings = [];
		}
		if (state.user) {
			try {
				const data = await api("/leagues");
				state.leagues = Array.isArray(data.leagues) ? data.leagues : [];
				if (state.leagueId && !state.leagues.some((l) => l.id === state.leagueId)) {
					state.leagueId = null;
					state.leagueDetail = null;
				}
				if (state.leagueId) await loadLeagueDetail(state.leagueId);
			} catch (err) {
				state.leagues = [];
				toast(err.message);
			}
		}
		state.ligaLoading = false;
		state.ligaLoaded = true;
	}

	async function loadLeagueDetail(id) {
		try {
			const data = await api("/leagues/" + encodeURIComponent(id));
			state.leagueDetail = data && data.league ? data : null;
		} catch (err) {
			state.leagueDetail = null;
			toast(err.message);
		}
	}

	function refreshLiga() {
		state.ligaLoaded = false;
		return loadLiga().then(() => {
			if (state.tab === "liga") render();
		});
	}

	function sortedStandings(list) {
		return list.slice().sort((a, b) =>
			(Number(b.complete) - Number(a.complete)) || (b.season - a.season));
	}

	function ligaList() {
		return sortedStandings(state.standings.filter((r) => !state.ligaGroup || r.groupId === state.ligaGroup));
	}

	function standingsTable(list, nextRound, emptyHtml) {
		if (!list.length) {
			return '<div class="empty"><div class="big">🏀</div>' + (emptyHtml || "<p>Todavía no hay equipos en la liga.</p>") + "</div>";
		}
		const rows = list.map((r, i) => {
			const initials = String(r.teamName || "?").split(/\s+/).slice(0, 2).map((w) => w[0]).join("");
			const rowCls = [r.isMine ? "is-me" : "", r.complete ? "" : "is-incomplete"].filter(Boolean).join(" ");
			return (
				'<tr class="' + rowCls + '">' +
					"<td>" + posBadge(i + 1) + "</td>" +
					'<td class="left"><div class="team-cell"><span class="logo sm logo-fallback">' + esc(initials) + "</span>" +
						"<div><span class='name'>" + esc(r.teamName) + (r.isMine ? " (tú)" : "") + "</span>" +
						"<span class='sub'>" + esc(r.nickname) + " · " + r.players + " jugadores" +
							(r.complete ? "" : " · incompleto") + "</span></div></div></td>" +
					"<td>" + esc(r.groupLabel) + "</td>" +
					'<td class="num-strong">' + (r.complete ? fmt(r.round) : "—") + "</td>" +
					'<td class="' + (r.complete ? "pts-strong" : "dim") + '">' + fmt(r.season) + "</td>" +
				"</tr>"
			);
		}).join("");
		return (
			'<div class="card"><div class="card-body tight"><div class="table-wrap"><table class="data">' +
				"<thead><tr><th>#</th><th class='left'>Equipo</th><th>Grupo</th><th>Proy. J" + nextRound + "</th><th>Media total</th></tr></thead>" +
				"<tbody>" + rows + "</tbody></table></div></div></div>" +
			'<div class="legend"><span>Los equipos incompletos aparecen al final hasta que fichan ' + state.data.meta.squadSize + " jugadores.</span></div>"
		);
	}

	function leagueForms() {
		if (!state.user) return "";
		const teamOption = (list) =>
			['<option value="">Sin equipo</option>'].concat(
				list.map((t, i) =>
					'<option value="' + esc(t.id) + '"' + (i === 0 ? " selected" : "") + ">" +
					esc(t.name) + " · " + esc(groupShort(t.groupId)) + "</option>"
				)
			).join("");
		if (state.leagueCreateOpen) {
			const choices = groupChoices();
			const groupId = state.leagueCreateGroup || (choices.length === 1 ? choices[0].id : ALL_GROUPS);
			const groupOptions = choices.map((g) =>
				'<option value="' + esc(g.id) + '"' + (g.id === groupId ? " selected" : "") + ">" + esc(groupName(g)) + "</option>"
			).join("");
			const myTeams = state.teams.filter((t) => groupId === ALL_GROUPS || t.groupId === groupId);
			return (
				'<form class="team-create" id="leagueCreateForm">' +
					'<div class="row">' +
						'<div class="field" style="flex:1 1 200px"><label for="leagueName">Nombre de la liga privada</label>' +
							'<input id="leagueName" name="name" minlength="3" maxlength="40" required placeholder="Ej. Los del barrio"></div>' +
						'<div class="field" style="flex:1 1 140px"><label for="leagueGroupSelect">Grupo</label>' +
							'<select id="leagueGroupSelect" name="groupId">' + groupOptions + "</select></div>" +
						'<div class="field" style="flex:1 1 190px"><label for="leagueTeamCreate">Tu equipo</label>' +
							'<select id="leagueTeamCreate" name="teamId">' + teamOption(myTeams) + "</select></div>" +
					"</div>" +
					'<div class="row"><button class="btn btn-primary btn-sm" type="submit">Crear liga</button>' +
						'<button class="btn btn-sm btn-ghost" type="button" data-league-cancel>Cancelar</button></div>' +
				"</form>"
			);
		}
		if (state.leagueJoinOpen) {
			return (
				'<form class="team-create" id="leagueJoinForm">' +
					'<div class="row">' +
						'<div class="field" style="flex:1 1 170px"><label for="leagueCode">Código de invitación</label>' +
							'<input id="leagueCode" name="code" maxlength="10" required placeholder="Ej. 7KQ2M9" style="text-transform:uppercase"></div>' +
						'<div class="field" style="flex:1 1 220px"><label for="leagueTeamJoin">Tu equipo</label>' +
							'<select id="leagueTeamJoin" name="teamId">' + teamOption(state.teams) + "</select></div>" +
					"</div>" +
					'<div class="row"><button class="btn btn-primary btn-sm" type="submit">Unirme</button>' +
						'<button class="btn btn-sm btn-ghost" type="button" data-league-cancel>Cancelar</button></div>' +
				"</form>"
			);
		}
		return "";
	}

	function leagueLeaderboard() {
		const detail = state.leagueDetail;
		if (!detail || !detail.league || detail.league.id !== state.leagueId) {
			return '<div class="empty"><div class="big">🏀</div><p>Cargando la liga…</p></div>';
		}
		const item = detail.league;
		const standings = sortedStandings(Array.isArray(detail.standings) ? detail.standings : []);
		const myPos = standings.findIndex((r) => r.isMine) + 1;
		const leagueGroup = item.groupId || ALL_GROUPS;
		const myTeams = state.teams.filter((t) => leagueGroup === ALL_GROUPS || t.groupId === leagueGroup);
		const teamPicker = myTeams.length
			? '<div class="team-bar"><span class="label">Tu equipo aquí</span>' +
				'<select class="search" id="leagueTeamSelect" style="min-width:220px">' +
					'<option value=""' + (detail.myTeamId ? "" : " selected") + ">Sin equipo</option>" +
					myTeams.map((t) =>
						'<option value="' + esc(t.id) + '"' + (t.id === detail.myTeamId ? " selected" : "") + ">" +
						esc(t.name) + " · " + esc(groupShort(t.groupId)) + "</option>"
					).join("") +
				"</select></div>"
			: '<div class="source-note">Necesitas un equipo' +
				(leagueGroup === ALL_GROUPS ? "" : " del " + esc(groupShort(leagueGroup))) +
				" para competir en esta liga. Créalo en «Mi quinteto».</div>";
		const actions =
			'<div class="toolbar" style="margin-top:14px">' +
				'<button class="btn btn-sm" data-copy="' + esc(item.code) + '">Copiar código ' + esc(item.code) + "</button>" +
				(item.isOwner
					? '<button class="btn btn-sm btn-danger" data-league-delete="' + esc(item.id) + '">Borrar liga</button>'
					: '<button class="btn btn-sm btn-ghost" data-league-leave="' + esc(item.id) + '">Salir de la liga</button>') +
			"</div>";
		return (
			'<div class="section-head"><h2>' + esc(item.name) + '</h2><span class="sub">' +
				esc(item.groupLabel) + " · " + item.members + (item.members === 1 ? " miembro" : " miembros") +
				" · Código " + esc(item.code) + "</span></div>" +
			teamPicker +
			actions +
			standingsTable(standings, state.data.meta.nextRound,
				"<p>Ningún miembro tiene equipo todavía. Crea uno en «Mi quinteto» y aparecerá aquí.</p>") +
			(standings.length
				? '<div class="alert' + (myPos > 0 && myPos <= 3 ? " ok" : "") + '">' +
					(myPos > 0
						? "Vas " + myPos + "º de " + standings.length + " con " + fmt(standings[myPos - 1].season) + " puntos de media."
						: state.teams.length
							? "Elige tu equipo arriba para entrar en la clasificación."
							: "Crea un equipo para aparecer en esta liga privada.") +
					"</div>"
				: "")
		);
	}

	function teamRosterTable() {
		if (squad.players.length === 0) {
			return '<div class="empty"><div class="big">🏀</div><p>Todavía no has fichado a nadie.</p>' +
				'<button class="btn btn-primary" data-goto="jugadores" style="margin-top:10px">Ir al mercado</button></div>';
		}
		return (
			'<div class="card"><div class="card-body tight"><div class="table-wrap"><table class="data">' +
				"<thead><tr><th class='left'>Jugador</th><th>PJ</th><th>Media</th><th>Última</th><th>Precio</th></tr></thead><tbody>" +
				squad.players.map((id) => {
					const p = playerById(id);
					if (!p) return "";
					const team = { name: p.team, logo: (teamById(p.teamId) || {}).logo };
					const lastLog = p.log && p.log.length ? p.log[p.log.length - 1] : null;
					return "<tr>" +
						'<td class="left"><div class="player-cell" data-player="' + esc(p.id) + '">' + logo(team, "sm") +
							"<div><span class='name'>" + esc(p.name) + (squad.captain === id ? " <span class='dim'>(C)</span>" : "") + "</span>" +
							"<span class='sub'>" + esc(p.team) + "</span></div></div></td>" +
						"<td>" + p.gp + "</td>" +
						'<td class="pts-strong">' + fmt(p.avgFp) + "</td>" +
						"<td>" + (lastLog ? fmt(lastLog.fp) : "—") + "</td>" +
						'<td class="price">' + p.price + "</td></tr>";
				}).join("") +
				"</tbody></table></div></div></div>"
		);
	}

	function viewLiga() {
		const meta = state.data.meta;
		if (!state.ligaLoaded && !state.ligaLoading) {
			loadLiga().then(() => {
				if (state.tab === "liga") render();
			});
		}

				const groupChips = '<div class="segmented" style="margin:4px 0 14px">' +
			[["", "Todos"]].concat(state.data.groups.map((g) => [g.id, groupName(g)]))
				.map(([id, label]) =>
					'<button class="' + (state.ligaGroup === id ? "active" : "") + '" data-liga-group="' + esc(id) + '">' + esc(label) + "</button>"
				).join("") + "</div>";

		const leagueChips = state.user
			? '<div class="segmented" style="margin:4px 0 10px">' +
				'<button class="' + (!state.leagueId ? "active" : "") + '" data-league="general">Liga general</button>' +
				state.leagues.map((l) =>
					'<button class="' + (state.leagueId === l.id ? "active" : "") + '" data-league="' + esc(l.id) + '">' + esc(l.name) + "</button>"
				).join("") +
				"</div>" +
				'<div class="toolbar" style="margin-bottom:12px">' +
					'<button class="btn btn-sm" data-league-create>Crear liga privada</button>' +
					'<button class="btn btn-sm btn-quiet" data-league-join>Unirme con código</button>' +
				"</div>"
			: "";

		const list = state.leagueId ? [] : ligaList();
		const myPos = list.findIndex((r) => r.isMine) + 1;
		const emptyStandings = state.user
			? "<p>Todavía no hay ningún equipo real. El tuyo puede ser el primero.</p>"
			: "<p>Todavía no hay equipos reales en la liga. Crea tu cuenta y sé el primero.</p>" +
				'<button class="btn btn-primary" data-auth="signup" style="margin-top:10px">Crear cuenta</button>';

		return (
			'<div class="section-head"><h2>Ligas</h2><span class="sub">Equipos reales · Jornada ' + meta.nextRound + "</span></div>" +
			(state.user
				? '<div class="source-note">Juega solo o crea una liga privada y comparte el código con tus amigos. En las clasificaciones solo aparece tu apodo, nunca tu email.</div>'
				: '<div class="account-cta"><div><b>Juega con tus amigos</b>' +
					"<span>Crea una cuenta para tener tu equipo en la liga y montar ligas privadas con código de invitación.</span></div>" +
					'<button class="btn btn-primary btn-sm" data-auth="signup">Crear cuenta</button></div>') +
			leagueChips +
			leagueForms() +
			(state.ligaError ? '<div class="alert">' + esc(state.ligaError) + "</div>" : "") +
			(state.leagueId
				? leagueLeaderboard()
				: groupChips +
					standingsTable(list, meta.nextRound, emptyStandings) +
					(list.length
						? '<div class="alert' + (myPos > 0 && myPos <= 3 ? " ok" : "") + '">' +
							(myPos > 0
								? "Vas " + myPos + "º de " + list.length + " con " + fmt(list[myPos - 1].season) + " puntos de media."
								: "Completa tu quinteto para entrar en la clasificación.") +
							"</div>"
						: "")) +
			'<div class="section-head"><h2>Tu plantilla</h2><span class="sub">Precio y rendimiento</span></div>' +
			teamRosterTable()
		);
	}

	async function createLeague(name, groupId, teamId) {
		try {
			const data = await api("/leagues", {
				method: "POST",
				body: JSON.stringify({ name, groupId, teamId: teamId || null }),
			});
			state.leagueCreateOpen = false;
			state.leagueCreateGroup = "";
			state.leagueId = data.league.id;
			state.leagueDetail = null;
			toast("Liga creada. Comparte el código " + data.league.code);
			await refreshLiga();
		} catch (err) {
			toast(err.message);
		}
	}

	async function joinLeague(code, teamId) {
		try {
			const data = await api("/leagues/join", {
				method: "POST",
				body: JSON.stringify({ code, teamId: teamId || null }),
			});
			state.leagueJoinOpen = false;
			state.leagueId = data.league.id;
			state.leagueDetail = null;
			toast("Te has unido a " + data.league.name);
			await refreshLiga();
		} catch (err) {
			toast(err.message);
		}
	}

	async function setLeagueTeam(leagueId, teamId) {
		if (!leagueId) return;

		try {
			await api("/leagues/" + encodeURIComponent(leagueId), {
				method: "PATCH",
				body: JSON.stringify({ teamId: teamId || null }),
			});
			toast(teamId ? "Equipo actualizado en la liga" : "Sin equipo en esta liga");
			await refreshLiga();
		} catch (err) {
			toast(err.message);
		}
	}

	async function leaveLeague(id) {
		if (!window.confirm("¿Salir de esta liga privada?")) return;
		try {
			await api("/leagues/" + encodeURIComponent(id), { method: "POST" });
			state.leagueId = null;
			state.leagueDetail = null;
			toast("Has salido de la liga");
			await refreshLiga();
		} catch (err) {
			toast(err.message);
		}
	}

	async function deleteLeague(id) {
		if (!window.confirm("¿Borrar esta liga privada para todos sus miembros?")) return;
		try {
			await api("/leagues/" + encodeURIComponent(id), { method: "DELETE" });
			state.leagueId = null;
			state.leagueDetail = null;
			toast("Liga borrada");
			await refreshLiga();
		} catch (err) {
			toast(err.message);
		}
	}

	function copyCode(code) {
		if (!navigator.clipboard) return toast("Código: " + code);
		navigator.clipboard.writeText(code).then(
			() => toast("Código " + code + " copiado"),
			() => toast("Código: " + code),
		);
	}

	// ------------------------------------------------------------ apodo
	function openNickname() {
		if (!state.user) return openAuth("login");
		$("#modalBody").innerHTML =
			'<div class="auth-head"><h2 id="modalName">Tu apodo</h2>' +
				"<p>Es el nombre que verán los demás en las clasificaciones. Tu email nunca aparece.</p></div>" +
			'<form class="auth-form" id="nicknameForm">' +
				'<div class="field"><label for="nickInput">Apodo</label>' +
					'<input id="nickInput" name="nickname" minlength="3" maxlength="20" required autocomplete="nickname" value="' + esc(state.user.nickname || "") + '"></div>' +
				'<div class="form-error" id="nickError"></div>' +
				'<button class="btn btn-primary" type="submit">Guardar apodo</button>' +
			"</form>";
		$("#playerModal").classList.add("open");
		$("#playerModal").setAttribute("aria-hidden", "false");
		const input = $("#nickInput");
		if (input) {
			input.focus();
			input.select();
		}
	}

	async function saveNickname(value) {
		try {
			const data = await api("/me", { method: "PATCH", body: JSON.stringify({ nickname: value }) });
			state.user = data.user || state.user;
			closeModal();
			state.ligaLoaded = false;
			render();
			toast("Apodo actualizado");
		} catch (err) {
			const el = $("#nickError");
			if (el) el.textContent = err.message;
		}
	}

	// ------------------------------------------------------------ modal
	function gameById(id) {
		return state.data.games.find((g) => g.id === id);
	}

	function clubGames(teamId) {
		return state.data.games
			.filter((g) => g.local.id === teamId || g.visitante.id === teamId)
			.sort((a, b) => a.round - b.round);
	}

	function gameOutcome(game, teamId) {
		if (!game || !game.played || game.homeScore == null || game.awayScore == null) return null;
		const home = game.local.id === teamId;
		const mine = home ? game.homeScore : game.awayScore;
		const theirs = home ? game.awayScore : game.homeScore;
		return { mine, theirs, won: mine > theirs, opponent: home ? game.visitante : game.local };
	}

	function teamStanding(teamId) {
		for (const group of state.data.groups) {
			const row = group.standings.find((r) => r.teamId === teamId);
			if (row) return { row, group };
		}
		return null;
	}

	function roundNav(label, meta, canPrev, canNext) {
		return (
			'<div class="round-nav">' +
				'<button class="btn btn-sm btn-ghost" data-round-step="-1"' + (canPrev ? "" : " disabled") + ' aria-label="Jornada anterior">‹</button>' +
				'<div class="round-nav-label"><b>' + label + "</b><span>" + meta + "</span></div>" +
				'<button class="btn btn-sm btn-ghost" data-round-step="1"' + (canNext ? "" : " disabled") + ' aria-label="Jornada siguiente">›</button>' +
			"</div>"
		);
	}

	function openModal() {
		$("#playerModal").classList.add("open");
		$("#playerModal").setAttribute("aria-hidden", "false");
	}

	function openPlayer(id) {
		const p = playerById(id);
		if (!p) return;
		const logs = (p.log || []).slice().sort((a, b) => a.round - b.round);
		state.modalKind = "player";
		state.modalPlayer = id;
		state.modalTeam = null;
		state.modalRound = logs.length ? logs[logs.length - 1].round : null;
		renderPlayerModal();
		openModal();
	}

	function renderPlayerModal() {
		const p = playerById(state.modalPlayer);
		if (!p) return;
		const team = { name: p.team, logo: (teamById(p.teamId) || {}).logo };
		const inSquad = squad.players.includes(p.id);
		const logs = (p.log || []).slice().sort((a, b) => a.round - b.round);
		const index = logs.findIndex((l) => l.round === state.modalRound);
		const pos = index >= 0 ? index : logs.length - 1;
		const log = pos >= 0 ? logs[pos] : null;
		const game = log ? gameById(log.gameId) : null;
		const outcome = game ? gameOutcome(game, p.teamId) : null;
		const maxFp = Math.max.apply(null, logs.map((l) => l.fp).concat([1]));
		const bars = logs.map((l) =>
			'<button class="log-bar' + (log && l.round === log.round ? " active" : "") +
				'" data-round-jump="' + l.round + '" title="J' + l.round + ": " + fmt(l.fp) + ' FP">' +
				'<i style="height:' + Math.max(4, (l.fp / maxFp) * 100) + '%"></i>' +
				"<span>J" + l.round + "</span></button>"
		).join("");
		const cells = log
			? [
				["PTS", log.pts],
				["T3", log.t3],
				log.t2 != null ? ["T2", log.t2] : null,
				log.tlMade != null ? ["TL", log.tlMade + "/" + log.tlAtt] : null,
				["Faltas", log.fouls],
				["FP", fmt(log.fp)],
			].filter(Boolean).map(([label, value]) =>
				"<div><span>" + label + "</span><b>" + value + "</b></div>"
			).join("")
			: "";
		const resultTag = !game
			? ""
			: game.played && outcome
				? '<span class="round-result ' + (outcome.won ? "win" : "loss") + '">' +
					(outcome.won ? "V " : "D ") + outcome.mine + "–" + outcome.theirs + "</span>"
				: '<span class="round-result pending">' +
					(game.round < state.data.meta.nextRound ? "Aplazado" : "Por jugar") + "</span>";
		const roundCard = log
			? '<div class="round-card">' +
				'<div class="round-card-top"><b>J' + log.round + "</b><span>vs " + esc(log.opponent) + "</span>" + resultTag + "</div>" +
				'<div class="round-stats">' + cells + "</div>" +
				'<div class="round-meta"><span>' + esc(fmtDay(game ? game.date : "")) + "</span>" +
					(game && game.time ? "<span>" + esc(game.time) + " h</span>" : "") +
					(game && game.venue ? "<span>" + esc(game.venue) + "</span>" : "") + "</div>" +
				"</div>"
			: '<div class="empty" style="padding:24px"><p>Sin partidos registrados esta temporada.</p></div>';

		$("#modalBody").innerHTML =
			'<div class="player-hero">' + logo(team, "lg") +
				"<div><h2 id='modalName'>" + esc(p.name) + "</h2>" +
				'<div class="sub">' + esc(p.team) + " · dorsal #" + p.dorsal + " · " + p.price + " créditos</div></div></div>" +
			'<div class="stat-grid">' +
				"<div><span>Partidos</span><b>" + p.gp + "</b></div>" +
				"<div><span>Puntos</span><b>" + p.pts + "</b></div>" +
				"<div><span>Media</span><b>" + fmt(p.avgPts) + "</b></div>" +
				"<div><span>FP media</span><b>" + fmt(p.avgFp) + "</b></div>" +
				"<div><span>Triples</span><b>" + p.t3 + "</b></div>" +
				"<div><span>Tiros libres</span><b>" + p.tlMade + "/" + p.tlAtt + "</b></div>" +
				"<div><span>Faltas</span><b>" + p.fouls + "</b></div>" +
				"<div><span>FP total</span><b>" + fmt(p.fp) + "</b></div>" +
			"</div>" +
			'<div class="section-head" style="margin:20px 0 8px"><h3 style="font-size:18px;margin:0">Jornada a jornada</h3>' +
				'<span class="sub">' + (logs.length ? "J" + logs[0].round + " – J" + logs[logs.length - 1].round : "Sin datos") + "</span></div>" +
			(logs.length
				? roundNav("Jornada " + log.round,
					esc(log.opponent) + (game && game.date ? " · " + esc(fmtDay(game.date)) : ""),
					pos > 0, pos < logs.length - 1)
				: "") +
			roundCard +
			'<div class="log-chart">' + (bars || '<span class="dim">Sin partidos registrados</span>') + "</div>" +
			'<div class="toolbar" style="margin-top:18px">' +
				(inSquad
					? '<button class="btn btn-danger" data-remove="' + esc(p.id) + '">Quitar del quinteto</button>'
					: isPlayerLocked(p.id)
						? '<button class="btn btn-ghost" disabled title="Su equipo ya está jugando">Equipo en juego</button>'
						: state.user && !squad.id
							? '<button class="btn btn-ghost" disabled title="Crea un equipo antes de fichar">Sin equipo</button>'
							: '<button class="btn btn-primary" data-add="' + esc(p.id) + '">Fichar por ' + p.price + " créditos</button>") +
				'<button class="btn btn-ghost" data-close>Cerrar</button>' +
			"</div>";
	}

	function openTeam(teamId, round) {
		const team = teamById(teamId);
		if (!team) return;
		const games = clubGames(team.id);
		const played = games.filter((g) => g.played);
		state.modalKind = "team";
		state.modalTeam = team.id;
		state.modalPlayer = null;
		const target = round != null ? round : played.length ? played[played.length - 1].round : (games[0] || {}).round;
		state.modalRound = games.some((g) => g.round === target) ? target : (games[0] || {}).round;
		renderTeamModal();
		openModal();
	}

	function renderTeamModal() {
		const team = teamById(state.modalTeam);
		if (!team) return;
		const standing = teamStanding(team.id);
		const row = standing ? standing.row : null;
		const group = standing ? standing.group : null;
		const games = clubGames(team.id);
		const outcomes = games.map((g) => gameOutcome(g, team.id)).filter(Boolean);
		const won = outcomes.filter((o) => o.won).length;
		const lost = outcomes.length - won;
		const pf = outcomes.reduce((sum, o) => sum + o.mine, 0);
		const pc = outcomes.reduce((sum, o) => sum + o.theirs, 0);
		const diff = pf - pc;
		const ppg = outcomes.length ? pf / outcomes.length : 0;
		const form = teamForm(team.id, 5).map((r) =>
			'<span class="form-chip ' + (r === "V" ? "win" : "loss") + '" title="' + (r === "V" ? "Victoria" : "Derrota") + '">' + r + "</span>"
		).join("");
		const index = games.findIndex((g) => g.round === state.modalRound);
		const game = index >= 0 ? games[index] : null;
		const outcome = game ? gameOutcome(game, team.id) : null;
		const opponent = game ? (game.local.id === team.id ? game.visitante : game.local) : null;
		const scoreTag = !game
			? ""
			: game.played && outcome
				? '<span class="round-result ' + (outcome.won ? "win" : "loss") + '">' +
					(outcome.won ? "V " : "D ") + outcome.mine + "–" + outcome.theirs + "</span>"
				: '<span class="round-result pending">' +
					(game.round < state.data.meta.nextRound ? "Aplazado" : "Por jugar") + "</span>";
		const teams = state.data.teams.slice().sort((a, b) => a.name.localeCompare(b.name, "es"));
		const teamIndex = teams.findIndex((t) => t.id === team.id);
		const options = state.data.groups.map((g) =>
			'<optgroup label="' + esc(groupName(g)) + '">' +
				teams.filter((t) => t.groupId === g.id).map((t) =>
					'<option value="' + esc(t.id) + '"' + (t.id === team.id ? " selected" : "") + ">" + esc(t.name) + "</option>"
				).join("") + "</optgroup>"
		).join("");
		const roster = state.data.players.filter((p) => p.teamId === team.id).sort((a, b) => b.fp - a.fp);
		const rosterRows = roster.map((p) =>
			"<tr>" +
				'<td class="left"><div class="player-cell" data-player="' + esc(p.id) + '"><div>' +
					'<span class="name">' + esc(p.name) + '</span><span class="sub">#' + p.dorsal + "</span></div></div></td>" +
				"<td>" + p.gp + "</td><td>" + p.pts + '</td><td class="pts-strong">' + fmt(p.avgFp) +
				'</td><td class="dim">' + fmt(p.fp) + "</td></tr>"
		).join("");
		const diffLabel = (diff > 0 ? "+" : "") + diff;

		$("#modalBody").innerHTML =
			'<div class="player-hero">' + logo(team, "lg") +
				"<div><h2 id='modalName'>" + esc(team.name) + "</h2>" +
				'<div class="sub">' + esc(group ? groupName(group) : "") +
					(row ? " · " + row.pos + "º · " + row.points + " pts" : "") + "</div></div></div>" +
			'<div class="stat-grid">' +
				"<div><span>Jugados</span><b>" + outcomes.length + "</b></div>" +
				"<div><span>Ganados</span><b>" + won + "</b></div>" +
				"<div><span>Perdidos</span><b>" + lost + "</b></div>" +
				"<div><span>Puntos liga</span><b>" + (row ? row.points : won * 2 + lost) + "</b></div>" +
				"<div><span>PF</span><b>" + pf + "</b></div>" +
				"<div><span>PC</span><b>" + pc + "</b></div>" +
				"<div><span>DIF</span><b>" + diffLabel + "</b></div>" +
				"<div><span>PPP</span><b>" + fmt(ppg) + "</b></div>" +
			"</div>" +
			'<div class="h2h" style="margin:-8px 0 16px">' +
				h2hBar("Puntos a favor / en contra", pf, pc) + "</div>" +
			'<div class="round-meta" style="margin:-6px 0 14px"><span>Racha</span><span class="form-list">' +
				(form || '<span class="dim">—</span>') + "</span></div>" +
			'<div class="team-nav-row">' +
				'<button class="btn btn-sm btn-ghost" data-team-step="-1"' + (teamIndex > 0 ? "" : " disabled") + ' aria-label="Equipo anterior">‹</button>' +
				'<select class="search" id="teamPickerModal" aria-label="Elegir equipo">' + options + "</select>" +
				'<button class="btn btn-sm btn-ghost" data-team-step="1"' + (teamIndex < teams.length - 1 ? "" : " disabled") + ' aria-label="Equipo siguiente">›</button>' +
			"</div>" +
			(games.length && game
				? roundNav("Jornada " + game.round, opponent ? "vs " + esc(opponent.name) : "", index > 0, index < games.length - 1)
				: "") +
			(game
				? '<div class="round-card">' +
					'<div class="round-card-top"><b>J' + game.round + "</b><span>" + (game.local.id === team.id ? "Local" : "Visitante") + "</span>" + scoreTag + "</div>" +
					'<div class="round-meta" style="margin-top:0"><span>' + esc(fmtDay(game.date)) + "</span>" +
						(game.time ? "<span>" + esc(game.time) + " h</span>" : "") +
						(game.venue ? "<span>" + esc(game.venue) + "</span>" : "") + "</div>" +
					"</div>"
				: "") +
			'<div class="section-head" style="margin:20px 0 8px"><h3 style="font-size:18px;margin:0">Jugadores</h3>' +
				'<span class="sub">' + roster.length + " en el mercado</span></div>" +
			(roster.length
				? '<div class="table-wrap"><table class="data"><thead><tr><th class="left">Jugador</th><th>PJ</th><th>PTS</th>' +
					"<th>FP/partido</th><th>FP total</th></tr></thead><tbody>" + rosterRows + "</tbody></table></div>"
				: '<p class="dim">Sin jugadores registrados.</p>') +
			'<div class="toolbar" style="margin-top:16px"><button class="btn btn-ghost" data-close>Cerrar</button></div>';
	}

	// ------------------------------------------------------- ficha de partido
	function openGame(id) {
		if (!gameById(id)) return;
		state.modalKind = "game";
		state.modalGame = id;
		state.modalPlayer = null;
		state.modalTeam = null;
		renderGameModal();
		openModal();
	}

	// Estadísticas de cada jugador en ese partido, sacadas de su log por gameId.
	function gameBox(teamId, gameId) {
		return state.data.players
			.filter((p) => p.teamId === teamId)
			.map((p) => {
				const line = (p.log || []).find((l) => l.gameId === gameId);
				return line ? { player: p, line } : null;
			})
			.filter(Boolean)
			.sort((a, b) => b.line.fp - a.line.fp || b.line.pts - a.line.pts);
	}

	function boxTotals(box) {
		return box.reduce((acc, row) => {
			acc.pts += row.line.pts || 0;
			acc.t2 += row.line.t2 || 0;
			acc.t3 += row.line.t3 || 0;
			acc.tl += row.line.tlMade || 0;
			acc.fouls += row.line.fouls || 0;
			acc.fp += row.line.fp || 0;
			return acc;
		}, { pts: 0, t2: 0, t3: 0, tl: 0, fouls: 0, fp: 0 });
	}

	// Comparativa de equipo en gráfico: la barra se reparte entre los dos equipos.
	function h2hBar(label, home, away, digits) {
		const text = (v) => fmt(v, digits == null ? 0 : digits);
		const total = home + away;
		const pct = total > 0 ? (home / total) * 100 : 50;
		return '<div class="chart-row">' +
			'<div class="chart-top">' +
				'<b class="' + (home > away ? "lead" : "") + '">' + text(home) + "</b>" +
				"<span>" + label + "</span>" +
				'<b class="' + (away > home ? "lead" : "") + '">' + text(away) + "</b>" +
			"</div>" +
			'<div class="chart-track">' +
				'<i class="home" style="width:' + pct.toFixed(1) + '%"></i>' +
				'<i class="away" style="width:' + (100 - pct).toFixed(1) + '%"></i>' +
			"</div></div>";
	}

	function boxTable(box) {
		if (!box.length) return '<p class="dim" style="padding:10px 0">Sin estadísticas individuales.</p>';
		const rows = box.map((row) =>
			"<tr>" +
				'<td class="left"><div class="player-cell" data-player="' + esc(row.player.id) + '" title="Ver ficha del jugador">' +
					'<div><span class="name">' + esc(row.player.name) + '</span>' +
					'<span class="sub">#' + row.player.dorsal + "</span></div></div></td>" +
				"<td>" + (row.line.pts || 0) + "</td>" +
				"<td>" + (row.line.t2 || 0) + "</td>" +
				"<td>" + (row.line.t3 || 0) + "</td>" +
				'<td class="dim">' + (row.line.tlMade || 0) + "/" + (row.line.tlAtt || 0) + "</td>" +
				"<td>" + (row.line.fouls || 0) + "</td>" +
				'<td class="pts-strong">' + fmt(row.line.fp) + "</td>" +
			"</tr>"
		).join("");
		const totals = boxTotals(box);
		return '<div class="table-wrap"><table class="data box">' +
			'<thead><tr><th class="left">Jugador</th><th>PTS</th><th>T2</th><th>T3</th><th>TL</th><th>F</th><th>FP</th></tr></thead>' +
			"<tbody>" + rows +
				'<tr class="totals"><td class="left">Total</td><td>' + totals.pts + "</td><td>" + totals.t2 +
				"</td><td>" + totals.t3 + "</td><td>" + totals.tl + "</td><td>" + totals.fouls +
				"</td><td>" + fmt(totals.fp) + "</td></tr>" +
			"</tbody></table></div>";
	}

	function renderGameModal() {
		const base = gameById(state.modalGame);
		if (!base) return;
		// El marcador de la federación adelanta el resultado y el estado del partido.
		const liveMatch = (state.liveMatches || []).find((m) =>
			(m.status === "live" || m.status === "final") && (dataGameForLive(m) || {}).id === base.id);
		const inPlay = Boolean(liveMatch && liveMatch.status === "live" && !base.played);
		const game = !base.played && liveMatch && liveMatch.local && liveMatch.away
			? Object.assign({}, base, {
				played: liveMatch.status === "final",
				live: liveMatch.status === "final",
				homeScore: liveMatch.local.score,
				awayScore: liveMatch.away.score,
			})
			: base;
		const played = Boolean(game.played);
		const group = state.data.groups.find((g) => g.id === game.groupId);
		const homeWin = played && game.homeScore != null && game.homeScore > game.awayScore;
		const awayWin = played && game.awayScore != null && game.awayScore > game.homeScore;
		const side = (team, win) =>
			'<div class="match-side' + (win ? " win" : "") + '" data-club="' + esc(team.id) + '" title="Ver ficha del equipo">' +
				logo(team, "lg") + "<span>" + esc(team.name) + "</span></div>";
		const dateText = [fmtDay(game.date), game.time ? game.time + " h" : ""].filter(Boolean).join(" · ");
		const score = played || inPlay
			? '<div class="match-score"><span class="nums"><b>' + (game.homeScore == null ? "–" : game.homeScore) + "</b><i>·</i><b>" +
				game.awayScore + "</b></span><small>" + esc(dateText) + "</small></div>"
			: '<div class="match-score"><span class="nums"><b class="vs">vs</b></span><small>' +
				esc(dateText || "Fecha sin confirmar") + "</small></div>";

		const tags = [
			"J" + game.round,
			group ? groupName(group) : "",
			game.venue || "",
			game.postponed ? "Aplazado" : "",
			inPlay ? "En directo" : game.live ? "Final · en directo" : "",
		].filter(Boolean);

		const homeBox = played ? gameBox(game.local.id, game.id) : [];
		const awayBox = played ? gameBox(game.visitante.id, game.id) : [];
		const homeTotals = boxTotals(homeBox);
		const awayTotals = boxTotals(awayBox);
		const hasBox = homeBox.length + awayBox.length > 0;

		const boxHtml = hasBox
			? '<div class="section-head" style="margin:20px 0 10px"><h3 style="font-size:18px;margin:0">Cara a cara</h3>' +
				'<span class="sub">Totales del partido</span></div>' +
				'<div class="h2h">' +
				h2hBar("Puntos", homeTotals.pts, awayTotals.pts) +
				h2hBar("Canastas de 2", homeTotals.t2, awayTotals.t2) +
				h2hBar("Triples", homeTotals.t3, awayTotals.t3) +
				h2hBar("Tiros libres", homeTotals.tl, awayTotals.tl) +
				h2hBar("Faltas", homeTotals.fouls, awayTotals.fouls) +
				h2hBar("Puntos fantasy", homeTotals.fp, awayTotals.fp, 1) +
				"</div>" +
				'<div class="section-head" style="margin:20px 0 10px"><h3 style="font-size:18px;margin:0">Estadísticas por jugador</h3>' +
				'<span class="sub">Pulsa un jugador para ver su temporada</span></div>' +
				'<div class="grid-2">' +
					'<section class="card"><div class="card-head"><h3>' + esc(game.local.name) + '</h3><span class="tag">' + game.homeScore + '</span></div>' +
						'<div class="card-body">' + boxTable(homeBox) + "</div></section>" +
					'<section class="card"><div class="card-head"><h3>' + esc(game.visitante.name) + '</h3><span class="tag">' + game.awayScore + '</span></div>' +
						'<div class="card-body">' + boxTable(awayBox) + "</div></section>" +
				"</div>"
			: inPlay
				? '<div class="alert" style="margin-top:16px"><b>Partido en juego.</b> El marcador se actualiza cada 30 segundos desde la federación; las estadísticas de cada jugador aparecerán al terminar.</div>'
				: played
					? '<div class="alert" style="margin-top:16px"><b>Marcador del directo.</b> El acta de este partido todavía no está publicada, así que aún no hay estadísticas individuales. En unos minutos estarán aquí.</div>'
					: (function () {
						const row = (teamId) => (teamStanding(teamId) || {}).row || null;
						const home = row(game.local.id);
						const away = row(game.visitante.id);
						if (!home || !away) return '<p class="dim" style="margin-top:14px">Este partido todavía no se ha jugado.</p>';
						const media = (r) => (r.played ? r.for / r.played : 0);
						return '<div class="section-head" style="margin:20px 0 10px"><h3 style="font-size:18px;margin:0">Cara a cara de la temporada</h3>' +
							'<span class="sub">Aún no se ha jugado</span></div>' +
							'<div class="h2h">' +
							h2hBar("Partidos jugados", home.played, away.played) +
							h2hBar("Ganados", home.won, away.won) +
							h2hBar("Puntos a favor", home.for, away.for) +
							h2hBar("Puntos en contra", home.against, away.against) +
							h2hBar("Media anotada", media(home), media(away), 1) +
							"</div>";
					})();

		$("#modalBody").innerHTML =
			'<div class="match-hero">' + side(game.local, homeWin) + score + side(game.visitante, awayWin) + "</div>" +
			'<div class="round-meta" style="margin-top:0">' +
				tags.map((t) => "<span>" + esc(t) + "</span>").join("") + "</div>" +
			boxHtml +
			'<div class="toolbar" style="margin-top:18px">' +
				'<button class="btn btn-ghost" data-close>Cerrar</button></div>';
	}

	function stepRound(dir) {
		if (state.modalKind === "player") {
			const p = playerById(state.modalPlayer);
			const rounds = (p && p.log ? p.log : []).map((l) => l.round).sort((a, b) => a - b);
			const i = rounds.indexOf(state.modalRound);
			if (i < 0 || rounds[i + dir] == null) return;
			state.modalRound = rounds[i + dir];
			renderPlayerModal();
		} else if (state.modalKind === "team") {
			const games = clubGames(state.modalTeam);
			const i = games.findIndex((g) => g.round === state.modalRound);
			const next = games[i + dir];
			if (!next) return;
			state.modalRound = next.round;
			renderTeamModal();
		}
	}

	function stepTeam(dir) {
		const teams = state.data.teams.slice().sort((a, b) => a.name.localeCompare(b.name, "es"));
		const i = teams.findIndex((t) => t.id === state.modalTeam);
		const next = teams[i + dir];
		if (!next) return;
		openTeam(next.id, state.modalRound);
	}

	function closeModal() {
		$("#playerModal").classList.remove("open");
		$("#playerModal").setAttribute("aria-hidden", "true");
	}

	// ------------------------------------------------------------ rendering
	function render() {
		if (!state.data) return;
		renderAccount();
		$$(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === state.tab));
		const view = $("#view");
		view.innerHTML =
			state.tab === "clasificacion" ? viewClasificacion() :
			state.tab === "jugadores" ? viewJugadores() :
			state.tab === "quinteto" ? viewQuinteto() :
			state.tab === "liga" ? viewLiga() :
			state.tab === "live" ? viewLive() :
			viewJornada();
		startCountdown();
		startLiveTimer();
	}

	function go(tab) {
		state.tab = tab;
		state.page = 0;
		if (location.hash !== "#" + tab) history.replaceState(null, "", "#" + tab);
		render();
		window.scrollTo({ top: 0, behavior: "auto" });
	}

	// ------------------------------------------------------------ events
	function bind() {
		document.addEventListener("click", (e) => {
			const userMenu = $("#userMenu");
			if (userMenu && userMenu.open && !e.target.closest("#userMenu")) userMenu.open = false;

			const tab = e.target.closest(".tab");
			if (tab) return go(tab.dataset.tab);

			const sortBtn = e.target.closest("[data-sort]");
			if (sortBtn) {
				const key = sortBtn.dataset.sort;
				if (state.sortKey === key) state.sortDir = -state.sortDir;
				else {
					state.sortKey = key;
					state.sortDir = key === "name" ? 1 : -1;
				}
				state.page = 0;
				return render();
			}

			if (e.target.closest("[data-live-refresh]")) {
				loadLive(false).then(() => {
					if (state.tab === "live") render();
				});
				return;
			}

			const goto = e.target.closest("[data-goto]");
			if (goto) return go(goto.dataset.goto);

			const groupChip = e.target.closest("[data-group]");
			if (groupChip) {
				state.group = groupChip.dataset.group;
				return render();
			}

			const add = e.target.closest("[data-add]");
			if (add) {
				addPlayer(add.dataset.add);
				if ($("#playerModal").classList.contains("open")) closeModal();
				return;
			}

			const remove = e.target.closest("[data-remove]");
			if (remove) {
				removePlayer(remove.dataset.remove);
				if ($("#playerModal").classList.contains("open")) closeModal();
				return;
			}

			const cap = e.target.closest("[data-captain]");
			if (cap) return toggleCaptain(cap.dataset.captain);

			const pick = e.target.closest("[data-pick]");
			if (pick) return go("jugadores");

			const page = e.target.closest("[data-page]");
			if (page) {
				state.page = Math.max(0, state.page + Number(page.dataset.page));
				return render();
			}

			const club = e.target.closest("[data-club]");
			if (club) return openTeam(club.dataset.club);

			const gameEl = e.target.closest("[data-game]");
			if (gameEl) return openGame(gameEl.dataset.game);

			const roundStep = e.target.closest("[data-round-step]");
			if (roundStep) return stepRound(Number(roundStep.dataset.roundStep));

			const roundJump = e.target.closest("[data-round-jump]");
			if (roundJump && state.modalKind === "player") {
				state.modalRound = Number(roundJump.dataset.roundJump);
				return renderPlayerModal();
			}

			const teamStep = e.target.closest("[data-team-step]");
			if (teamStep) return stepTeam(Number(teamStep.dataset.teamStep));

			const player = e.target.closest("[data-player]");
			if (player) return openPlayer(player.dataset.player);

			if (e.target.closest("[data-close]")) return closeModal();

			const auth = e.target.closest("[data-auth]");
			if (auth) return openAuth(auth.dataset.auth);

			const teamChip = e.target.closest("[data-team]");
			if (teamChip) return selectTeam(teamChip.dataset.team);

			const ligaGroup = e.target.closest("[data-liga-group]");
			if (ligaGroup) {
				state.ligaGroup = ligaGroup.dataset.ligaGroup;
				return render();
			}

			const leagueChip = e.target.closest("[data-league]");
			if (leagueChip) {
				const id = leagueChip.dataset.league;
				state.leagueId = id === "general" ? null : id;
				state.leagueDetail = null;
				state.leagueCreateOpen = false;
				state.leagueJoinOpen = false;
				if (state.leagueId) loadLeagueDetail(state.leagueId).then(render);
				return render();
			}

			if (e.target.closest("[data-league-create]")) {
				state.leagueCreateOpen = !state.leagueCreateOpen;
				state.leagueJoinOpen = false;
				state.leagueCreateGroup = "";
				return render();
			}

			if (e.target.closest("[data-league-join]")) {
				state.leagueJoinOpen = !state.leagueJoinOpen;
				state.leagueCreateOpen = false;
				return render();
			}

			if (e.target.closest("[data-league-cancel]")) {
				state.leagueCreateOpen = false;
				state.leagueJoinOpen = false;
				return render();
			}

			const leagueLeave = e.target.closest("[data-league-leave]");
			if (leagueLeave) return leaveLeague(leagueLeave.dataset.leagueLeave);

			const leagueDelete = e.target.closest("[data-league-delete]");
			if (leagueDelete) return deleteLeague(leagueDelete.dataset.leagueDelete);

			const copy = e.target.closest("[data-copy]");
			if (copy) return copyCode(copy.dataset.copy);

			if (e.target.closest("#nickBtn")) {
				const menu = $("#userMenu");
				if (menu) menu.open = false;
				return openNickname();
			}

			if (e.target.closest("[data-create-team]")) {
				state.createOpen = !state.createOpen;
				return render();
			}

			const deleteTeamBtn = e.target.closest("[data-delete-team]");
			if (deleteTeamBtn) return removeTeam(deleteTeamBtn.dataset.deleteTeam);

			if (e.target.closest("#logoutBtn")) return logout();

			if (e.target.closest("#cancelCreate")) {
				state.createOpen = false;
				return render();
			}

			if (e.target.closest("#clearSquad")) {
				squad.players = [];
				squad.captain = null;
				saveSquad();
				updateSquadBadge();
				return render();
			}
		});

		document.addEventListener("input", (e) => {
			if (e.target.id === "searchInput") {
				state.search = e.target.value;
				state.page = 0;
				const pos = e.target.selectionStart;
				render();
				const input = $("#searchInput");
				if (input) {
					input.focus();
					input.setSelectionRange(pos, pos);
				}
			}
		});

		document.addEventListener("change", (e) => {
			if (e.target.id === "teamFilter") {
				state.teamFilter = e.target.value;
				state.page = 0;
				render();
			}
			if (e.target.id === "priceFilter") {
				state.priceFilter = e.target.value;
				state.page = 0;
				render();
			}
			if (e.target.id === "fpFilter") {
				state.fpFilter = e.target.value;
				state.page = 0;
				render();
			}
			if (e.target.id === "teamPickerModal") {
				openTeam(e.target.value, state.modalRound);
				return;
			}
			if (e.target.id === "leagueGroupSelect") {
				state.leagueCreateGroup = e.target.value;
				return render();
			}
			if (e.target.id === "leagueTeamSelect") {
				setLeagueTeam(state.leagueId, e.target.value);
				return;
			}
			if (e.target.id === "sortSelect") {
				state.sortKey = e.target.value;
				state.sortDir = e.target.value === "name" ? 1 : -1;
				state.page = 0;
				render();
			}
		});

		document.addEventListener("keydown", (e) => {
			if (e.key === "Escape") closeModal();
		});

		document.addEventListener("submit", (e) => {
			if (e.target.id === "authForm") {
				e.preventDefault();
				submitAuth(e.target);
				return;
			}
			if (e.target.id === "createTeamForm") {
				e.preventDefault();
				const form = new FormData(e.target);
				createTeam(String(form.get("groupId") || ""), String(form.get("teamName") || ""))
					.catch((err) => toast(err.message));
			}
			if (e.target.id === "leagueCreateForm") {
				e.preventDefault();
				const form = new FormData(e.target);
				createLeague(
					String(form.get("name") || ""),
					String(form.get("groupId") || ""),
					String(form.get("teamId") || ""),
				);
			}
			if (e.target.id === "leagueJoinForm") {
				e.preventDefault();
				const form = new FormData(e.target);
				joinLeague(String(form.get("code") || ""), String(form.get("teamId") || ""));
			}
			if (e.target.id === "nicknameForm") {
				e.preventDefault();
				saveNickname(String(new FormData(e.target).get("nickname") || ""));
			}
		});

		window.addEventListener("hashchange", () => {
			const tab = location.hash.replace("#", "");
			if (["jornada", "live", "clasificacion", "jugadores", "quinteto", "liga"].includes(tab)) {
				state.tab = tab;
				render();
			}
		});
	}

	// ------------------------------------------------------------ boot
	function init() {
		const hash = location.hash.replace("#", "");
		if (["jornada", "live", "clasificacion", "jugadores", "quinteto", "liga"].includes(hash)) {
			state.tab = hash;
		}

		fetch(DATA_URL, { cache: "no-store" })
			.then((r) => {
				if (!r.ok) throw new Error("HTTP " + r.status);
				return r.json();
			})
			.catch(() => {
				if (window.__LV_LEAGUE_DATA__) return window.__LV_LEAGUE_DATA__;
				throw new Error("No se pudo cargar data/league.json");
			})
			.then(async (data) => {
				state.data = data;
				state.group = data.groups[0].id;
				loadGuestSquad();
				const logged = await restoreSession();
				if (!logged) squad = cloneSquad(guestSquad);
				updateSquadBadge();
				$("#updatedAt").textContent = fmtIso(data.meta.generatedAt);
				bind();
				render();
			})
			.catch((err) => {
				console.error(err);
				$("#view").innerHTML =
					'<div class="empty" style="padding:80px 20px"><div class="big">⚠️</div>' +
					"<h2>No se pudieron cargar los datos</h2>" +
					"<p>Comprueba que <code>data/league.json</code> existe y sirve el sitio por HTTP.</p></div>";
			});
	}

	init();
})();
