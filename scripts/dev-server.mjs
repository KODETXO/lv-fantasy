/* Local dev server: static files + /api routed to the same Vercel handler.
 * Usage: npm run dev   (http://localhost:8000)
 * Uses embedded PGlite unless DATABASE_URL is set.
 */
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PORT = Number(process.env.PORT || 8000);

const MIME = {
	".html": "text/html; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".js": "application/javascript; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".svg": "image/svg+xml",
	".ico": "image/x-icon",
	".webp": "image/webp",
	".txt": "text/plain; charset=utf-8",
};

const api = (await import(new URL("../api/[...path].js", import.meta.url).href)).default;

const server = createServer(async (req, res) => {
	try {
		if (req.url.startsWith("/api/") || req.url === "/api") {
			await api(req, res);
			return;
		}

		const urlPath = decodeURIComponent(req.url.split("?")[0]);
		const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
		const filePath = resolve(join(ROOT, normalize(rel)));
		if (!filePath.startsWith(ROOT.endsWith(sep) ? ROOT : ROOT + sep)) {
			res.statusCode = 403;
			res.end("Forbidden");
			return;
		}

		const info = await stat(filePath).catch(() => null);
		if (!info || info.isDirectory()) {
			res.statusCode = 404;
			res.setHeader("Content-Type", "text/plain; charset=utf-8");
			res.end("Not found");
			return;
		}

		const body = await readFile(filePath);
		res.statusCode = 200;
		res.setHeader("Content-Type", MIME[extname(filePath).toLowerCase()] || "application/octet-stream");
		res.setHeader("Content-Length", body.length);
		if (filePath.includes(`${sep}data${sep}`)) res.setHeader("Cache-Control", "no-store");
		res.end(body);
	} catch (err) {
		console.error(err);
		res.statusCode = 500;
		res.end("Server error");
	}
});

server.listen(PORT, () => {
	console.log(`LV Fantasy dev → http://localhost:${PORT}`);
});
