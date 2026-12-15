#!/usr/bin/env python3
"""
Scraper for the LIGA VASCA CADETE MASCULINA (Federación Vasca de Baloncesto).

Source: https://basketbasko.com/es/group/?id=2879
API:    esb.optimalwayconsulting.com (datos de competición) +
        msstats.optimalwayconsulting.com (estadísticas de cada partido)
Output: data/league.json  (+ downloaded club logos in assets/logos/)

Usage:  python3 scripts/scrape.py
"""

from __future__ import annotations

import base64
import json
import os
import re
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

MADRID = ZoneInfo("Europe/Madrid")

GROUP_ID = "2879"
SEASON = "2026"
GROUP_NAME = "Liga Vasca Cadete Masculina"
WEB_SOURCE = "https://basketbasko.com/es/group/?id=2879"

ESB_BASE = "https://esb.optimalwayconsulting.com/esf/1/GxgkvuHIaZfnRat0UN9xafd8TyzGDHjN"
MSSTATS_BASE = "https://msstats.optimalwayconsulting.com/v1/esf"
TOKEN_URL = "https://basketbasko.com/wp-json/owbasket/v1/stats-token"
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"

CACHE_DIR = os.path.join(os.path.dirname(__file__), "..", ".cache")
DATA_PATH = os.path.join(os.path.dirname(__file__), "..", "data", "league.json")
LOGO_DIR = os.path.join(os.path.dirname(__file__), "..", "assets", "logos")

# Fantasy scoring
PT_PER_POINT = 1.0
BONUS_PER_TRIPLE = 1.0
PT_PER_FREE_THROW = 0.5
PENALTY_PER_FOUL = 1.0

os.makedirs(CACHE_DIR, exist_ok=True)


def clean(text) -> str:
    return re.sub(r"\s+", " ", str(text or "")).strip()


def slugify(text: str) -> str:
    text = unicodedata.normalize("NFKD", str(text)).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def decode_payload(raw: str):
    """The federation API answers either plain JSON or base64-encoded JSON."""
    raw = raw.strip()
    try:
        return json.loads(raw)
    except ValueError:
        pass
    decoded = base64.b64decode(raw).decode("utf-8", errors="replace")
    return json.loads(decoded)


def esb_json(path: str):
    url = f"{ESB_BASE}/{path.lstrip('/')}"
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=40) as resp:
        payload = decode_payload(resp.read().decode("utf-8", errors="replace"))
    if payload.get("result") == "ERROR":
        raise RuntimeError(f"API error {path}: {payload.get('message')}")
    return payload.get("messageData")


def cached_json(path: str, cache_name: str):
    cached = os.path.join(CACHE_DIR, cache_name)
    if os.path.exists(cached) and os.path.getsize(cached) > 0:
        try:
            with open(cached, encoding="utf-8") as fh:
                return json.load(fh)
        except ValueError:
            pass
    data = esb_json(path)
    with open(cached, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False)
    return data


# --------------------------------------------------------------- stats auth
_token = None


def stats_token() -> str:
    global _token
    if _token:
        return _token
    body = json.dumps({}).encode("utf-8")
    req = urllib.request.Request(
        TOKEN_URL,
        data=body,
        method="POST",
        headers={
            "User-Agent": UA,
            "Accept": "application/json",
            "Content-Type": "application/json",
            "Origin": "https://basketbasko.com",
            "Referer": WEB_SOURCE,
        },
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        payload = json.loads(resp.read().decode("utf-8", errors="replace"))
    token = payload.get("token") or ""
    if not token:
        raise RuntimeError(f"No stats token: {payload}")
    _token = token
    return token


def fetch_match_stats(match_uuid: str, match_id: str):
    cache_name = f"box_{match_uuid}.json"
    cached = os.path.join(CACHE_DIR, cache_name)
    if os.path.exists(cached) and os.path.getsize(cached) > 0:
        try:
            with open(cached, encoding="utf-8") as fh:
                data = json.load(fh)
            if data.get("boxscore"):
                return data
        except ValueError:
            pass
    url = f"{MSSTATS_BASE}/matches/{urllib.parse.quote(match_uuid)}/stats?currentSeason=true"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": UA,
            "Accept": "application/json",
            "Authorization": "Bearer " + stats_token(),
            "federation": "esf",
            "Origin": "https://basketbasko.com",
            "Referer": f"https://basketbasko.com/es/match/?id={match_id}&tab=1",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=40) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
    except (urllib.error.HTTPError, urllib.error.URLError) as exc:
        print(f"  ! stats failed for match {match_id}: {exc}")
        return None
    if data.get("boxscore"):
        with open(cached, "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False)
    return data


# ------------------------------------------------------------------ helpers
def int_or_none(value):
    try:
        if value is None or str(value).strip() == "":
            return None
        return int(float(value))
    except (TypeError, ValueError):
        return None


def parse_match_day(value: str):
    """'2026-12-19 12:00:00' → ('19/12/2026', '12:00')."""
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?", str(value or ""))
    if not m:
        return "", ""
    date = f"{int(m.group(3)):02d}/{int(m.group(2)):02d}/{m.group(1)}"
    clock = f"{int(m.group(4)):02d}:{m.group(5)}" if m.group(4) else ""
    return date, clock


def iso_to_dmy(value: str) -> str:
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})", str(value or ""))
    if not m:
        return ""
    return f"{int(m.group(3)):02d}/{int(m.group(2)):02d}/{m.group(1)}"


def same_week(round_date: str, match_date: str) -> bool:
    """True if the match date is the round date or within that same week."""
    def parse(value):
        m = re.match(r"(\d{1,2})/(\d{1,2})/(\d{4})", str(value or ""))
        if not m:
            return None
        try:
            return datetime(int(m.group(3)), int(m.group(2)), int(m.group(1)))
        except ValueError:
            return None
    a, b = parse(round_date), parse(match_date)
    if not a or not b:
        return True
    return abs((b - a).days) <= 7


def fantasy_points(p: dict) -> float:
    value = (
        p["pts"] * PT_PER_POINT
        + p["t3"] * BONUS_PER_TRIPLE
        + p["tlMade"] * PT_PER_FREE_THROW
        - p["fouls"] * PENALTY_PER_FOUL
    )
    return round(value, 1)


# -------------------------------------------------------------------- logos
def download_logo(src: str, team_name: str, logos: dict[str, str]) -> str:
    if team_name in logos and logos[team_name]:
        return logos[team_name]
    if not src:
        logos.setdefault(team_name, "")
        return logos[team_name]
    clean_src = src.split("?")[0]
    ext = os.path.splitext(clean_src)[1] or ".png"
    fname = slugify(team_name) + ext
    dest = os.path.join(LOGO_DIR, fname)
    rel = f"assets/logos/{fname}"
    logos[team_name] = rel
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return rel
    url = src if src.startswith("http") else f"https://basketbasko.com/{src.lstrip('./')}"
    url = urllib.parse.quote(url, safe=":/[]@!$&'()*+,;=%~")
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=30) as resp, open(dest, "wb") as fh:
            fh.write(resp.read())
    except Exception as exc:  # logo is decorative; never fail the build over it
        print(f"  ! logo failed for {team_name}: {exc}")
    return rel


# --------------------------------------------------------------------- main
def main() -> None:
    os.makedirs(LOGO_DIR, exist_ok=True)
    os.makedirs(os.path.dirname(DATA_PATH), exist_ok=True)
    logos: dict[str, str] = {}

    print(f"Fetching group {GROUP_ID} (season {SEASON})...")
    resultats = esb_json(f"FCBQWeb/resultats/{GROUP_ID}")
    games_doc = esb_json(f"FCBQWeb/getAllGamesByGrupWithMatchRecords/{GROUP_ID}")
    group_info = resultats.get("group") or games_doc.get("group") or {}

    group_name = clean(group_info.get("categoryName") or GROUP_NAME)
    competition = clean(group_info.get("competitionName") or "")
    print(f"  {group_name} · {competition}")

    # Standings
    raw_standing = resultats.get("standing") or games_doc.get("standing") or []
    standings = []
    for row in raw_standing:
        name = clean(row.get("teamName"))
        if not name or name.upper() == "DESCANSA":
            continue
        team_id = str(row.get("idTeam"))
        played = int_or_none(row.get("matchPlayed")) or 0
        won = int_or_none(row.get("matchWin")) or 0
        lost = int_or_none(row.get("matchLost")) or 0
        scored = int_or_none(row.get("matchScoreFavour")) or 0
        against = int_or_none(row.get("matchScoreAgainst")) or 0
        points = int_or_none(row.get("standingScore"))
        if points is None:
            points = won * 2 + lost
        standings.append({
            "pos": int_or_none(row.get("position")) or len(standings) + 1,
            "teamId": team_id,
            "name": name,
            "played": played,
            "won": won,
            "lost": lost,
            "for": scored,
            "against": against,
            "diff": scored - against,
            "points": points,
        })
    standings.sort(key=lambda r: r["pos"])

    # Teams and games
    teams: dict[str, dict] = {}
    for row, raw in zip(standings, [r for r in raw_standing if clean(r.get("teamName")).upper() != "DESCANSA"]):
        team_id = row["teamId"]
        logo_src = raw.get("entityLogo") or raw.get("logo") or ""
        teams[team_id] = {
            "id": team_id,
            "name": row["name"],
            "groupId": GROUP_ID,
            "logo": download_logo(logo_src, row["name"], logos),
        }

    all_games: list[dict] = []
    rounds = games_doc.get("rounds") or {}
    for round_key in sorted(rounds, key=lambda k: int(k)):
        rnd = int(round_key)
        round_data = rounds[round_key]
        calendar_date = iso_to_dmy(round_data.get("date"))
        matches = round_data.get("matches") or {}
        for match_key, m in matches.items():
            local_id = str(m.get("idLocalTeam") or "")
            away_id = str(m.get("idVisitorTeam") or "")
            if not local_id or not away_id:
                continue
            local_name = clean(m.get("nameLocalTeam"))
            away_name = clean(m.get("nameVisitorTeam"))
            for tid, tname, logo_src, fallback_name in (
                (local_id, local_name, m.get("logoLocal"), m.get("nameLocalTeamOrganization")),
                (away_id, away_name, m.get("logoVisitant"), m.get("nameVisitorTeamOrganization")),
            ):
                if tid not in teams:
                    teams[tid] = {
                        "id": tid,
                        "name": tname or clean(fallback_name),
                        "groupId": GROUP_ID,
                        "logo": "",
                    }
                if tname:
                    teams[tid]["name"] = tname
                if not teams[tid]["logo"] or (logo_src and teams[tid]["logo"].startswith("assets/logos") and not os.path.exists(os.path.join(os.path.dirname(__file__), "..", teams[tid]["logo"]))):
                    teams[tid]["logo"] = download_logo(logo_src, teams[tid]["name"], logos)

            date, clock = parse_match_day(m.get("matchDay"))
            if not date:
                date = calendar_date
            state = str(m.get("state") or "0")
            home_score = int_or_none(m.get("localScore"))
            away_score = int_or_none(m.get("visitorScore"))
            is_live = bool(m.get("isLive"))
            played = state == "1" and home_score is not None and away_score is not None
            game = {
                "id": str(m.get("idMatch") or match_key),
                "groupId": GROUP_ID,
                "round": rnd,
                "calendarDate": calendar_date,
                "date": date,
                "time": clock,
                "venue": clean(m.get("nameField")),
                "local": {
                    "id": local_id,
                    "name": teams[local_id]["name"],
                    "logo": teams[local_id]["logo"],
                },
                "visitante": {
                    "id": away_id,
                    "name": teams[away_id]["name"],
                    "logo": teams[away_id]["logo"],
                },
                "played": played,
            }
            if played:
                game["homeScore"] = home_score
                game["awayScore"] = away_score
            if is_live and not played:
                game["live"] = True
            # Un partido jugado o pendiente fuera de las fechas de su jornada
            # es un aplazado.
            if calendar_date and date and not same_week(calendar_date, date):
                game["postponed"] = True
            game["_uuid"] = m.get("matchCallUuid") or ""
            all_games.append(game)

    print(f"  standings: {len(standings)} teams, calendar: {len(all_games)} games")

    # Previous snapshot: keep postponed flag when the federation still lists a
    # game of an earlier round as pending.
    previous: dict[str, dict] = {}
    if os.path.exists(DATA_PATH):
        try:
            with open(DATA_PATH, encoding="utf-8") as fh:
                for g in json.load(fh).get("games", []):
                    if g.get("postponed"):
                        previous[str(g.get("id"))] = g
        except (ValueError, KeyError):
            previous = {}
    for game in all_games:
        old = previous.get(game["id"])
        if old and old.get("postponed"):
            game["postponed"] = True

    # Box scores (player stats) for played games
    played_games = [g for g in all_games if g["played"]]
    print(f"\nFetching {len(played_games)} box scores...")
    try:
        stats_token()
    except Exception as exc:
        print(f"  ! could not get stats token: {exc}")

    def load_one(game):
        uuid = game.get("_uuid")
        if not uuid:
            return game, None
        try:
            return game, fetch_match_stats(uuid, game["id"])
        except Exception as exc:
            print(f"  ! stats failed for match {game['id']}: {exc}")
            return game, None

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(load_one, played_games))

    def extract_box(data):
        """Return {side: [player dicts]} from msstats boxscore period 0."""
        if not data:
            return None
        boxscore = data.get("boxscore") or []
        if not boxscore:
            return None
        totals = next((b for b in boxscore if b.get("period") == 0), boxscore[0])
        out = {}
        for side in ("local", "visitor"):
            side_data = totals.get(side) or {}
            players = []
            for p in side_data.get("players") or []:
                acc = p.get("accumulated") or {}
                comp = p.get("computed") or {}
                seconds = comp.get("seconds")
                if seconds is not None and int_or_none(seconds) == 0:
                    continue  # did not play
                if int_or_none(p.get("dorsal")) is None and not acc:
                    continue
                players.append({
                    "dorsal": int_or_none(p.get("dorsal")) or 0,
                    "name": clean(p.get("name") or p.get("shortName")),
                    "pts": int_or_none(acc.get("pts")) or 0,
                    "t2": int_or_none(acc.get("t2m")) or 0,
                    "t3": int_or_none(acc.get("t3m")) or 0,
                    "tlMade": int_or_none(acc.get("ftm")) or 0,
                    "tlAtt": int_or_none(acc.get("fta")) or 0,
                    "fouls": int_or_none(acc.get("fc")) or 0,
                })
            out[side] = players
        return out

    players: dict[tuple, dict] = {}
    for game, data in results:
        box = extract_box(data)
        if not box:
            continue
        for side, side_game in (("local", "local"), ("visitante", "visitante")):
            team_ref = game[side_game]
            team_id = team_ref["id"]
            team = teams.get(team_id, {})
            rows = box.get("local" if side == "local" else "visitor") or []
            for p in rows:
                if not p["name"]:
                    continue
                key = (team_id, p["name"].upper())
                base_id = slugify(f"{team.get('name', '')}-{p['name']}")
                if key not in players:
                    existing_ids = {rec["id"] for rec in players.values()}
                    pid = base_id
                    if pid in existing_ids:
                        pid = f"{base_id}-{p['dorsal']}"
                    rec = {
                        "id": pid,
                        "name": p["name"],
                        "teamId": team_id,
                        "team": team.get("name", team_ref.get("name", "")),
                        "groupId": GROUP_ID,
                        "dorsal": p["dorsal"],
                        "gp": 0,
                        "pts": 0,
                        "t2": 0,
                        "t3": 0,
                        "tlMade": 0,
                        "tlAtt": 0,
                        "fouls": 0,
                        "fp": 0.0,
                        "log": [],
                    }
                    players[key] = rec
                rec = players[key]
                if p["dorsal"] and not rec["dorsal"]:
                    rec["dorsal"] = p["dorsal"]
                rec["gp"] += 1
                rec["pts"] += p["pts"]
                rec["t2"] += p["t2"]
                rec["t3"] += p["t3"]
                rec["tlMade"] += p["tlMade"]
                rec["tlAtt"] += p["tlAtt"]
                rec["fouls"] += p["fouls"]
                fp = fantasy_points(p)
                rec["fp"] = round(rec["fp"] + fp, 1)
                rec["log"].append({
                    "round": game["round"],
                    "gameId": game["id"],
                    "opponent": (game["visitante"] if side == "local" else game["local"]).get("name", ""),
                    "pts": p["pts"],
                    "t2": p["t2"],
                    "t3": p["t3"],
                    "tlMade": p["tlMade"],
                    "tlAtt": p["tlAtt"],
                    "fouls": p["fouls"],
                    "fp": fp,
                })

    player_list = []
    for rec in players.values():
        rec["avgPts"] = round(rec["pts"] / rec["gp"], 1) if rec["gp"] else 0
        rec["avgFp"] = round(rec["fp"] / rec["gp"], 1) if rec["gp"] else 0
        rec["price"] = max(4, round(4 + rec["avgFp"] * 0.65))
        player_list.append(rec)
    player_list.sort(key=lambda p: (-p["fp"], p["name"]))

    # Market: only players with at least one game recorded
    market = [p for p in player_list if p["gp"] >= 1]

    last_played = max((g["round"] for g in all_games if g.get("played")), default=0)
    upcoming = [g for g in all_games if not g.get("played") and g["round"] >= last_played]
    next_round = min((g["round"] for g in upcoming), default=last_played + 1)

    def kickoff(game: dict) -> datetime | None:
        raw = clean(str(game.get("date") or game.get("calendarDate") or ""))
        m = re.match(r"(\d{1,2})/(\d{1,2})/(\d{4})", raw)
        if not m:
            return None
        moment = datetime(int(m.group(3)), int(m.group(2)), int(m.group(1)), tzinfo=MADRID)
        hm = re.match(r"(\d{1,2}):(\d{2})", clean(str(game.get("time") or "")))
        if hm:
            moment = moment.replace(hour=int(hm.group(1)), minute=int(hm.group(2)))
        return moment

    first_upcoming = [kickoff(g) for g in all_games if not g.get("played")]
    first_upcoming = [d for d in first_upcoming if d is not None]
    market_closes_at = (
        min(first_upcoming).astimezone(timezone.utc).isoformat(timespec="seconds")
        if first_upcoming else None
    )

    # Never expose the internal match uuid.
    for game in all_games:
        game.pop("_uuid", None)

    team_ids = sorted({g[side]["id"] for g in all_games for side in ("local", "visitante")})
    out_group = {
        "id": GROUP_ID,
        "name": GROUP_NAME,
        "rawName": clean(group_info.get("nameGroup") or "Unico"),
        "standings": standings,
        "teams": team_ids,
    }

    payload = {
        "meta": {
            "league": "LIGA VASCA CADETE MASCULINA",
            "season": "2026/27",
            "source": WEB_SOURCE,
            "categoryId": GROUP_ID,
            "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "nextRound": next_round,
            "marketClosesAt": market_closes_at,
            "scoring": {
                "point": PT_PER_POINT,
                "tripleBonus": BONUS_PER_TRIPLE,
                "freeThrow": PT_PER_FREE_THROW,
                "foulPenalty": PENALTY_PER_FOUL,
            },
            "squadSize": 5,
            "maxPerClub": 2,
            "budget": 50,
        },
        "groups": [out_group],
        "teams": sorted(teams.values(), key=lambda t: t["name"]),
        "games": sorted(all_games, key=lambda g: (g["round"], g.get("date", ""), g["id"])),
        "players": market,
    }

    with open(DATA_PATH, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, separators=(",", ":"))
    # Respaldo para abrir el sitio sin servidor HTTP (file://) o si falta el JSON.
    fallback_path = os.path.join(os.path.dirname(__file__), "..", "assets", "js", "league-fallback.js")
    with open(fallback_path, "w", encoding="utf-8") as fh:
        fh.write("window.__LV_LEAGUE_DATA__=")
        json.dump(payload, fh, ensure_ascii=False, separators=(",", ":"))
        fh.write(";\n")
    print(f"\nWrote {DATA_PATH}: {len(payload['games'])} games, {len(market)} players, "
          f"{len(teams)} teams")


if __name__ == "__main__":
    main()
