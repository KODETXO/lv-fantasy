# LV Fantasy — Liga Vasca Cadete Masculina

Sitio fantasy para la liga **LIGA VASCA CADETE MASCULINA** (Federación Vasca de
Baloncesto), con datos reales de
[basketbasko.com](https://basketbasko.com/es/group/?id=2879).

Incluye resultados, clasificación, mercado de jugadores, quintetos fantasy con
presupuesto y capitán, marcador en directo, fichas de partido y de equipo, y
clasificaciones entre los equipos reales, además de ligas privadas con código de
invitación para jugar con tus amigos. Con cuenta, tus quintetos se guardan en el
servidor; sin cuenta puedes jugar igualmente (se guardan en el navegador).
Al crear la cuenta, el quinteto de invitado se guarda automáticamente como primer
equipo.

## Uso

```bash
npm install
npm run dev
# abre http://localhost:8000
```

El servidor de desarrollo sirve el sitio y las funciones de `/api`. Sin `DATABASE_URL`
usa **PGlite** (Postgres embebido) en `.data/pglite`, así que no hace falta instalar nada
más para probar las cuentas en local.

## Cuentas y equipos

Al crear la cuenta se elige un **apodo**. El apodo es lo único que se ve en las
clasificaciones: el email nunca se muestra. Se puede cambiar en cualquier momento
pulsándolo en la cabecera.

Sin equipo no se puede fichar: hasta crear el primero, el mercado muestra un aviso y los
botones de fichar quedan desactivados. Sin cuenta se puede seguir probando el mercado,
pero el sitio avisa de que ese equipo **no se guardará en ninguna cuenta** (solo en el
navegador) y no competirá en la liga.

El mercado se cierra **por equipo**, no de golpe: al empezar el partido de un club solo
se bloquean sus jugadores; los demás siguen disponibles hasta que empiece su propio
partido. Se puede quitar a cualquiera del quinteto en todo momento.

Desde «Tu quinteto» se pueden crear más equipos y cambiar entre ellos con las pestañas
de equipo. El botón **Borrar equipo** elimina el equipo abierto (no se puede deshacer).

Reglas de plantilla: 5 jugadores, máximo 2 por club, 50 créditos. Se validan otra vez en
el servidor, no solo en el navegador.

Sesiones con cookie `HttpOnly` (30 días) y contraseñas con `scrypt`. Endpoints:

```
POST   /api/auth/signup   { email, password, nickname, groupId, players?, captain? }
POST   /api/auth/login    { email, password }
POST   /api/auth/logout
GET    /api/me            → { user, teams }
GET    /api/teams
POST   /api/teams         { groupId, teamName? }
PUT    /api/teams/:id     { players, captain, name? }
DELETE /api/teams/:id
PATCH  /api/me            { nickname }
GET    /api/live          → { updatedAt, matches } (marcador en directo)
GET    /api/liga          → { standings, nextRound } (público, solo apodos)
GET    /api/leagues
POST   /api/leagues       { name }
POST   /api/leagues/join  { code, teamId? }
GET    /api/leagues/:id
PATCH  /api/leagues/:id   { teamId }   (elige el equipo que compite)
POST   /api/leagues/:id   (salir)      DELETE /api/leagues/:id (solo el creador)
```

## Ligas privadas

Desde la pestaña «Ligas» cualquier cuenta puede crear una liga privada. Recibe un
código de 6 caracteres que se comparte con los amigos: ellos entran en «Ligas» →
«Unirme con código». La clasificación de la liga suma los equipos de todos sus
miembros, ordenados por puntos fantasy de la temporada.

Cada liga privada tiene un **grupo** y se elige también el **equipo** con el que se
compite. Dentro de la liga, el selector «Tu equipo aquí» permite cambiarlo o quedarse
sin equipo.

## Actualizar los datos

```bash
python3 scripts/scrape.py
```

El scraper lee la competición de basketbasko.com a través de su API (clasificación,
calendario y todos los partidos con marcador, fecha, hora y pista), descarga las
estadísticas de cada partido jugado y calcula los puntos fantasy. Escribe
`data/league.json` y los escudos en `assets/logos/`. El marcador en directo y los
horarios de los próximos partidos se consultan cada 30 segundos en la pestaña **LIVE**
y en **Jornada** a través de `/api/live`.

La pestaña **Jornada** usa `/api/live`: en cuanto un partido aparece como final en el
marcador de la federación pasa a «Últimos resultados» (con la etiqueta «Final») sin
esperar a que el workflow publique la instantánea, y deja de estar en «Próxima
jornada». La próxima jornada es la más cercana que todavía tenga partidos por jugar:
cuando una jornada termina, la siguiente aparece sola, y los partidos atrasados se
quedan en «Aplazados pendientes».

`/api/live` también trae la fecha, la hora y el campo de los próximos partidos: en
cuanto la federación los publica se vuelcan en «Jornada» (y en la portada), sin
esperar a la siguiente actualización de datos. El workflow también publica los
cambios de fecha, hora o campo aunque todavía no haya terminado ningún partido.

Al pulsar cualquier partido se abre su ficha: marcador y pista, comparativa «cara a
cara» de los dos equipos en barras (puntos, canastas de 2, triples, tiros libres,
faltas y fantasy) y la tabla de cada jugador en ese partido. En los partidos que aún no
se han jugado la comparativa es de la temporada, y en los que acaban de terminar en
LIVE se muestra el marcador del directo mientras llega el acta. Al pulsar un jugador
se abre su ficha de temporada.

En producción esto se hace solo: el workflow `.github/workflows/update-data.yml`
comprueba los datos **cada 15 minutos de viernes a domingo** entre las 06:00 y las
22:00 UTC (GitHub no admite zonas horarias en el cron), y una vez al día el resto
del tiempo. Publica **en cuanto termina cualquier partido**: en ese momento el
resultado pasa a «Últimos resultados» y desaparece de «Próxima jornada». Hace
commit y push a `master`, lo que dispara el despliegue de Vercel.
También se puede lanzar a mano desde *Actions → Actualizar datos de la liga → Run workflow*.

## Puntuación fantasy

| Acción | Puntos |
| --- | --- |
| Punto anotado | +1 |
| Triple anotado | +1 |
| Tiro libre anotado | +0,5 |
| Falta personal | −1 |
| Capitán | ×2 |

Reglas de plantilla: 5 jugadores, máximo 2 por club, 50 créditos. El precio de cada
jugador se deriva de su media fantasy.

## Despliegue en Vercel

El proyecto ya está listo para Vercel: sitio estático + función Node `api/[...path].js`.
`vercel.json` incluye la instantánea de la liga en la función y define las cabeceras de
caché; `.vercelignore` deja fuera el scraper y la caché.

1. Crea una base Postgres (por ejemplo [Neon](https://neon.tech), plan gratuito) y copia
   su cadena de conexión.
2. En Vercel → *Settings → Environment Variables* añade `DATABASE_URL` con esa cadena
   (el esquema se crea solo en la primera petición).
3. Publica:

```bash
npx vercel login
npx vercel link --yes --project lv-fantasy
npx vercel deploy --prod
```

Sin `DATABASE_URL` el sitio sigue funcionando en modo invitado, pero el registro y el
acceso responderán `503`.

## Estructura

```
index.html              app de una sola página
assets/css/styles.css
assets/js/app.js
assets/logos/           escudos descargados
data/league.json        instantánea de la liga
api/[...path].js        API de cuentas y equipos
api/_lib/               base de datos, sesiones, validación, marcador en directo
scripts/dev-server.mjs  servidor local (estático + API)
scripts/scrape.py       generador de la instantánea
```
