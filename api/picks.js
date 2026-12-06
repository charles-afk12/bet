// GET /api/picks?home=ID&away=ID&homeName=..&awayName=..&homeAbbr=..&awayAbbr=..
// Top prop picks for one game, ranked by last-10 hit rate vs the book's line and price.
const { norm, nick, teamLogs, oddsFor } = require("./_lib");
const combo = (g, k) => (k === "pra" ? g.pts + g.reb + g.ast : k === "pa" ? g.pts + g.ast : k === "pr" ? g.pts + g.reb : g[k]);
const MAP = { player_points: ["PTS", "pts"], player_rebounds: ["REB", "reb"], player_assists: ["AST", "ast"], player_points_rebounds_assists: ["PRA", "pra"], player_points_assists: ["PA", "pa"], player_points_rebounds: ["PR", "pr"], player_threes: ["3PM", "tpm"] };
const PREF = ["fanduel", "draftkings", "betmgm", "caesars"];
module.exports = async (req, res) => {
  try {
    const q = req.query;
    const key = process.env.ODDS_API_KEY;
    if (!key) return res.json({ picks: [], note: "Add ODDS_API_KEY in Vercel to see picks." });
    const [A, B] = await Promise.all([teamLogs(q.home), teamLogs(q.away)]);
    const od = await oddsFor(q.homeName, q.awayName, key);
    if (!od || !(od.bookmakers || []).length) return res.json({ picks: [], note: "Lines not posted yet for this game." });
    const books = [...od.bookmakers].sort((x, y) => { const a = PREF.indexOf(x.key), b = PREF.indexOf(y.key); return (a < 0 ? 99 : a) - (b < 0 ? 99 : b); });
    const seen = new Map();
    for (const b of books)
      for (const m of b.markets || []) {
        const mm = MAP[m.key];
        if (!mm) continue;
        for (const o of m.outcomes || []) {
          const nm = norm(o.description);
          const inHome = A.players[nm], pl = inHome || B.players[nm];
          if (!pl || pl.games.length < 8 || o.point == null) continue;
          const id = `${nm}|${mm[0]}|${o.name}`;
          if (seen.has(id)) continue;
          const v = pl.games.map((g) => combo(g, mm[1]));
          const hit = o.name === "Over" ? v.filter((x) => x > o.point).length : v.filter((x) => x < o.point).length;
          const p = (hit + 1) / (v.length + 2);
          const dec = o.price > 0 ? o.price / 100 : 100 / -o.price;
          seen.set(id, { player: pl.name, team: inHome ? q.homeAbbr : q.awayAbbr, market: mm[0], side: o.name, line: o.point, price: o.price, book: b.title, hit, n: v.length, ev: +(p * dec - (1 - p)).toFixed(3) });
        }
      }

    // Team moneyline and handicap (spread) picks, from each team's last-10 results
    const T = [[q.home, q.homeName, q.homeAbbr, A], [q.away, q.awayName, q.awayAbbr, B]];
    const tseen = new Map();
    for (const b of books)
      for (const m of b.markets || []) {
        if (m.key !== "spreads") continue;
        for (const o of m.outcomes || []) {
          const t = T.find((x) => nick(x[1]) === nick(o.name));
          if (!t || t[3].margins.length < 8) continue;
          const kind = "Spread";
          const id = kind + t[2];
          if (tseen.has(id)) continue;
          const mg = t[3].margins;
          const hit = kind === "Moneyline" ? mg.filter((x) => x > 0).length : mg.filter((x) => x + o.point > 0).length;
          const p = (hit + 1) / (mg.length + 2), dec = o.price > 0 ? o.price / 100 : 100 / -o.price;
          tseen.set(id, { team: t[2], kind, line: o.point, price: o.price, book: b.title, hit, n: mg.length, ev: +(p * dec - (1 - p)).toFixed(3) });
        }
      }
    const stars = (ev) => (ev >= 0.4 ? 5 : ev >= 0.3 ? 4 : ev >= 0.2 ? 3 : ev >= 0.1 ? 2 : 1);
    const teamPicks = ["Spread"].map((k) => [...tseen.values()].filter((c) => c.kind === k && c.hit / c.n >= 0.6 && c.ev > 0).sort((a, b) => b.ev - a.ev)[0]).filter(Boolean).map((c) => ({ ...c, stars: stars(c.ev) }));
    const best = new Map();
    for (const c of seen.values()) {
      if (c.hit / c.n < 0.7 || c.ev <= 0) continue;
      const k = c.player;
      if (!best.has(k) || c.ev > best.get(k).ev) best.set(k, c);
    }
    const picks = [...best.values()].sort((a, b) => b.ev - a.ev).slice(0, 3)
      .map((c) => ({ ...c, stars: c.ev >= 0.4 ? 5 : c.ev >= 0.3 ? 4 : c.ev >= 0.2 ? 3 : c.ev >= 0.1 ? 2 : 1 }));
    res.setHeader("Cache-Control", "s-maxage=900, stale-while-revalidate=1800");
    res.json({ picks, teamPicks, note: picks.length || teamPicks.length ? null : (A.loaded + B.loaded ? "No strong picks for this game." : "Couldn’t load recent box scores."), debug: picks.length || teamPicks.length ? null : { homeBoxscores: A.loaded, awayBoxscores: B.loaded, homePlayers: Object.keys(A.players).length, awayPlayers: Object.keys(B.players).length, books: books.length } });
  } catch (err) { res.status(500).json({ picks: [], note: err.message }); }
};
