/* HTTP helpers for the Vercel Node functions. */

const MAX_BODY = 64 * 1024;

export function json(res, status, payload) {
	const body = JSON.stringify(payload);
	res.statusCode = status;
	res.setHeader("Content-Type", "application/json; charset=utf-8");
	res.setHeader("Cache-Control", "no-store");
	res.end(body);
}

export function readJson(req) {
	return new Promise((resolve, reject) => {
		let size = 0;
		const chunks = [];
		req.on("data", (chunk) => {
			size += chunk.length;
			if (size > MAX_BODY) {
				reject(Object.assign(new Error("Payload demasiado grande"), { status: 413 }));
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on("end", () => {
			if (!chunks.length) return resolve({});
			try {
				resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
			} catch {
				reject(Object.assign(new Error("JSON inválido"), { status: 400 }));
			}
		});
		req.on("error", reject);
	});
}

export function method(req, allowed) {
	const m = String(req.method || "GET").toUpperCase();
	if (!allowed.includes(m)) {
		throw Object.assign(new Error("Método no permitido"), { status: 405 });
	}
	return m;
}

export function normalizeEmail(value) {
	const email = String(value || "").trim().toLowerCase();
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 190) {
		throw Object.assign(new Error("Escribe un email válido"), { status: 400 });
	}
	return email;
}

export function checkNickname(value) {
	const nickname = String(value || "").trim().replace(/\s+/g, " ");
	if (nickname.length < 3 || nickname.length > 20) {
		throw Object.assign(new Error("El apodo debe tener entre 3 y 20 caracteres"), { status: 400 });
	}
	if (!/^[\p{L}\p{N} ._-]+$/u.test(nickname)) {
		throw Object.assign(new Error("El apodo solo admite letras, números, espacios, puntos, guiones y guiones bajos"), { status: 400 });
	}
	return nickname;
}

export function checkPassword(value) {
	const password = String(value || "");
	if (password.length < 8) {
		throw Object.assign(new Error("La contraseña necesita al menos 8 caracteres"), { status: 400 });
	}
	if (password.length > 200) {
		throw Object.assign(new Error("La contraseña es demasiado larga"), { status: 400 });
	}
	return password;
}
