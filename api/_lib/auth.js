/* Passwords (scrypt) and cookie sessions. */
import { randomBytes, createHash, timingSafeEqual, scrypt as scryptCb } from "node:crypto";
import { promisify } from "node:util";
import { query } from "./db.js";

const scrypt = promisify(scryptCb);
const COOKIE = "lv_session";
const SESSION_DAYS = 30;
const SCRYPT = { N: 16384, r: 8, p: 1 };

export async function hashPassword(password) {
	const salt = randomBytes(16);
	const key = await scrypt(password, salt, 64, SCRYPT);
	return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password, stored) {
	try {
		const [scheme, N, r, p, saltB64, hashB64] = String(stored).split("$");
		if (scheme !== "scrypt") return false;
		const salt = Buffer.from(saltB64, "base64");
		const expected = Buffer.from(hashB64, "base64");
		const actual = await scrypt(password, salt, expected.length, {
			N: Number(N), r: Number(r), p: Number(p),
		});
		return actual.length === expected.length && timingSafeEqual(actual, expected);
	} catch {
		return false;
	}
}

function hashToken(token) {
	return createHash("sha256").update(token).digest("hex");
}

function parseCookies(header) {
	const out = {};
	String(header || "").split(";").forEach((part) => {
		const i = part.indexOf("=");
		if (i < 0) return;
		const key = part.slice(0, i).trim();
		if (!key) return;
		out[key] = decodeURIComponent(part.slice(i + 1).trim());
	});
	return out;
}

function isHttps(req) {
	const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
	if (proto) return proto === "https";
	return Boolean(req.socket && req.socket.encrypted);
}

export async function startSession(req, res, userId) {
	const token = randomBytes(32).toString("base64url");
	const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
	await query(
		"insert into sessions (token_hash, user_id, expires_at) values ($1, $2, $3)",
		[hashToken(token), userId, expires.toISOString()],
	);
	const parts = [
		`${COOKIE}=${token}`,
		"Path=/",
		"HttpOnly",
		"SameSite=Lax",
		`Max-Age=${SESSION_DAYS * 86400}`,
	];
	if (isHttps(req)) parts.push("Secure");
	res.setHeader("Set-Cookie", parts.join("; "));
}

export async function endSession(req, res) {
	const token = parseCookies(req.headers.cookie)[COOKIE];
	if (token) await query("delete from sessions where token_hash = $1", [hashToken(token)]);
	const parts = [`${COOKIE}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
	if (isHttps(req)) parts.push("Secure");
	res.setHeader("Set-Cookie", parts.join("; "));
}

export async function currentUser(req) {
	const token = parseCookies(req.headers.cookie)[COOKIE];
	if (!token) return null;
	const rows = await query(
		`select u.id, u.email, u.nickname, u.created_at
		   from sessions s join users u on u.id = s.user_id
		  where s.token_hash = $1 and s.expires_at > now()`,
		[hashToken(token)],
	);
	return rows[0] || null;
}
