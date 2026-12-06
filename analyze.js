// GET /api/analyze?q=jalen%20brunson
// Stats/schedule: ESPN public JSON (no key). Prop lines: The Odds API (optional, set ODDS_API_KEY).
const LEAGUE_PA = 114; // rough league-average points allowed per game; edit as the season moves
const H = { "user-agent": "Mozilla/5.0" };
const j = async (u) => {
  const r = await fetch(u, { headers: H });
  if (!r.ok) throw new Error(`${r.status} from ${new URL(u).host}`);
  return r.json();
};
const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f.'’-]/g, "").toLowerCase().trim();
const num = (v) => (v && typeof v === "object" ? +(v.value ?? v.displayValue) : +v);
const nick = (s) => norm(s).split(" ").pop();

module.exports = async (req, res) => {
  try {
    const q = (req.query.q || "").trim();
    if (!q) return res.status(400).json({ error: "Type a player name." });

    // 1) find the player
    const s = await j(`https://site.web.api.espn.com/apis/common/v3/search?query=${encodeURIComponent(q)}&limit=10&type=player&sport=basketball&league=nba`);
    const items = s.items || (s.results || []).flatMap((r) => r.contents || []);
    const hit = items.find((x) => /l:46|nba/i.test(`${x.uid || ""}${x.league || ""}`)) || items[0];
    if (!hit) return res.status(404).json({ error: `No NBA player found for "${q}".` });
    const id = hit.id || (String(hit.uid).match(/a:(\d+)/) || [])[1];

    // 2) player + team
    const a = (await j(`https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/${id}`)).athlete;
    const team = a.team;

    // 3) game log -> last 10 games played
    const gl = await j(`https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/${id}/gamelog`);
    const L = gl.labels || gl.names || [];
    const ix = (n) => L.indexOf(n);
    const rows = [];
    const seen = new Set();
    for (const st of gl.seasonTypes || [])
      for (const c of st.categories || [])
        for (const e of c.events || []) {
          const m = (gl.events || {})[e.eventId];
          if (!m || seen.has(e.eventId)) continue;
          seen.add(e.eventId);
          const g = (k) => (ix(k) < 0 ? 0 : parseFloat(e.stats[ix(k)]) || 0);
          const tp = String(e.stats[ix("3PT")] || "0-0").split("-")[0];
          rows.push({
            date: m.gameDate, opp: m.opponent && m.opponent.abbreviation, home: m.atVs !== "@",
            result: m.gameResult, min: g("MIN"), pts: g("PTS"), reb: g("REB"), ast: g("AST"), tpm: +tp || 0,
          });
        }
    rows.sort((x, y) => new Date(y.date) - new Date(x.date));
    const hasMin = ix("MIN") >= 0;
    let played = hasMin ? rows.filter((r) => r.min > 0) : rows;
    let games = played.slice(0, 10);

    // 4) next game
    const sc = await j(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/${team.id}/schedule`);
    const next = (sc.events || []).find((e) => {
      const c = e.competitions && e.competitions[0];
      return (c && c.status && c.status.type && c.status.type.state === "pre") || new Date(e.date) > new Date();
    });

    // Backup: if the game log came back empty, rebuild it from recent team box scores
    let debug = null;
    if (!games.length) {
      const done = (sc.events || [])
        .filter((e) => e.competitions && e.competitions[0].status.type.state === "post")
        .sort((x, y) => new Date(y.date) - new Date(x.date)).slice(0, 14);
      const sums = await Promise.all(done.map((e) =>
        j(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=${e.id}`).then((sm) => ({ e, sm })).catch(() => null)));
      const rows2 = [];
      for (const x of sums) {
        if (!x) continue;
        const { e, sm } = x;
        for (const t of (sm.boxscore && sm.boxscore.players) || []) {
          const st = t.statistics && t.statistics[0];
          if (!st) continue;
          const lab = st.labels || [];
          const at = (st.athletes || []).find((z) => String(z.athlete && z.athlete.id) === String(id));
          if (!at || !at.stats || !at.stats.length) continue;
          const gi = (k) => (lab.indexOf(k) < 0 ? 0 : parseFloat(at.stats[lab.indexOf(k)]) || 0);
          const comp = e.competitions[0];
          const opp = comp.competitors.find((c) => String(c.team.id) !== String(team.id));
          const me = comp.competitors.find((c) => String(c.team.id) === String(team.id));
          const tp = String(at.stats[lab.indexOf("3PT")] || "0-0").split("-")[0];
          rows2.push({ date: e.date, opp: opp.team.abbreviation, home: me.homeAway === "home", min: gi("MIN"), pts: gi("PTS"), reb: gi("REB"), ast: gi("AST"), tpm: +tp || 0 });
        }
      }
      played = rows2.filter((r) => r.min > 0);
      games = played.slice(0, 10);
      if (!games.length) debug = { gamelogKeys: Object.keys(gl), labels: L.slice(0, 20), seasonTypes: (gl.seasonTypes || []).length, eventCount: Object.keys(gl.events || {}).length, teamGamesChecked: done.length, boxscoresLoaded: sums.filter(Boolean).length };
    }
    let nextGame = null, oppDef = null, vsOpp = [];
    if (next) {
      const comp = next.competitions[0];
      const opp = comp.competitors.find((c) => String(c.team.id) !== String(team.id));
      const me = comp.competitors.find((c) => String(c.team.id) === String(team.id));
      nextGame = { date: next.date, home: me.homeAway === "home", oppId: opp.team.id, oppAbbr: opp.team.abbreviation, oppName: opp.team.displayName, teamName: team.displayName };

      // opponent defense from their last 10 completed games
      const os = await j(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/${opp.team.id}/schedule`);
      const done = (os.events || [])
        .filter((e) => e.competitions && e.competitions[0].status.type.state === "post")
        .sort((x, y) => new Date(y.date) - new Date(x.date)).slice(0, 10);
      let pa = 0, pf = 0, n = 0;
      for (const e of done) {
        const cs = e.competitions[0].competitors;
        const mine = cs.find((c) => String(c.team.id) === String(opp.team.id));
        const theirs = cs.find((c) => String(c.team.id) !== String(opp.team.id));
        const a1 = num(mine.score), b1 = num(theirs.score);
        if (isFinite(a1) && isFinite(b1)) { pf += a1; pa += b1; n++; }
      }
      if (n) oppDef = { games: n, pointsAllowed: +(pa / n).toFixed(1), pointsScored: +(pf / n).toFixed(1), leagueAvg: LEAGUE_PA };
      vsOpp = played.filter((r) => r.opp === opp.team.abbreviation).slice(0, 3);
    }

    // 5) optional: prop lines from The Odds API
    let lines = {}, oddsNote = null;
    const key = process.env.ODDS_API_KEY;
    if (!key) oddsNote = "No ODDS_API_KEY set: enter lines manually.";
    else if (nextGame) {
      try {
        const evs = await j(`https://api.the-odds-api.com/v4/sports/basketball_nba/events?apiKey=${key}`);
        const ev = evs.find((e) => [nick(e.home_team), nick(e.away_team)].includes(nick(nextGame.oppName)) && [nick(e.home_team), nick(e.away_team)].includes(nick(nextGame.teamName)));
        if (!ev) oddsNote = "No odds event found for that game yet.";
        else {
          const mk = "player_points,player_rebounds,player_assists,player_points_rebounds_assists,player_points_assists,player_points_rebounds,player_threes";
          const od = await j(`https://api.the-odds-api.com/v4/sports/basketball_nba/events/${ev.id}/odds?apiKey=${key}&regions=us&markets=${mk}&oddsFormat=american`);
          const map = { player_points: "PTS", player_rebounds: "REB", player_assists: "AST", player_points_rebounds_assists: "PRA", player_points_assists: "PA", player_points_rebounds: "PR", player_threes: "3PM" };
          const pref = ["fanduel", "draftkings", "betmgm", "caesars"];
          const books = (od.bookmakers || []).sort((x, y) => (pref.indexOf(x.key) + 99) % 99 - (pref.indexOf(y.key) + 99) % 99);
          for (const b of books)
            for (const m of b.markets || []) {
              const k = map[m.key];
              if (!k || lines[k]) continue;
              const mine = (m.outcomes || []).filter((o) => norm(o.description) === norm(a.displayName));
              const ov = mine.find((o) => o.name === "Over"), un = mine.find((o) => o.name === "Under");
              if (ov) lines[k] = { line: ov.point, over: ov.price, under: un ? un.price : -110, book: b.title };
            }
          if (!Object.keys(lines).length) oddsNote = "Book hasn’t posted props for this player yet.";
        }
      } catch (e) { oddsNote = "Odds lookup failed: " + e.message; }
    }

    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
    res.json({
      player: { id, name: a.displayName, pos: a.position && a.position.abbreviation, team: team.displayName, teamAbbr: team.abbreviation },
      games, nextGame, oppDef, vsOpp, lines, oddsNote, debug,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
