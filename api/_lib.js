const H = { "user-agent": "Mozilla/5.0" };
const SB = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba";
const j = async (u) => {
  const r = await fetch(u, { headers: H });
  if (!r.ok) throw new Error(`${r.status} from ${new URL(u).host}`);
  return r.json();
};
const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f.'’-]/g, "").toLowerCase().trim();
const nick = (s) => norm(s).split(" ").pop();
const num = (v) => (v && typeof v === "object" ? +(v.value ?? v.displayValue) : +v);
const cache = new Map();
const memo = async (k, ttl, fn) => {
  const c = cache.get(k);
  if (c && Date.now() - c.t < ttl) return c.v;
  const v = await fn();
  cache.set(k, { t: Date.now(), v });
  return v;
};

// Every player's last 10 games for one team, built from that team's recent box scores
function teamLogs(teamId) {
  return memo("team" + teamId, 30 * 60e3, async () => {
    const sc = await j(`${SB}/teams/${teamId}/schedule`);
    const done = (sc.events || [])
      .filter((e) => e.competitions && e.competitions[0].status.type.state === "post")
      .sort((x, y) => new Date(y.date) - new Date(x.date)).slice(0, 12);
    const sums = await Promise.all(done.map((e) => j(`${SB}/summary?event=${e.id}`).then((sm) => ({ e, sm })).catch(() => null)));
    const players = {};
    for (const x of sums) {
      if (!x) continue;
      const { e, sm } = x;
      const comp = e.competitions[0];
      const opp = comp.competitors.find((c) => String(c.team.id) !== String(teamId));
      const me = comp.competitors.find((c) => String(c.team.id) === String(teamId));
      for (const t of (sm.boxscore && sm.boxscore.players) || []) {
        if (String(t.team && t.team.id) !== String(teamId)) continue;
        const st = t.statistics && t.statistics[0];
        if (!st) continue;
        const lab = st.labels || [];
        for (const at of st.athletes || []) {
          if (!at.stats || !at.stats.length) continue;
          const gi = (k) => (lab.indexOf(k) < 0 ? 0 : parseFloat(at.stats[lab.indexOf(k)]) || 0);
          if (!(gi("MIN") > 0)) continue;
          const nm = at.athlete && at.athlete.displayName;
          if (!nm) continue;
          const tp = String(at.stats[lab.indexOf("3PT")] || "0-0").split("-")[0];
          const p = (players[norm(nm)] = players[norm(nm)] || { name: nm, games: [] });
          p.games.push({ date: e.date, opp: opp.team.abbreviation, home: me.homeAway === "home", pts: gi("PTS"), reb: gi("REB"), ast: gi("AST"), tpm: +tp || 0 });
        }
      }
    }
    for (const p of Object.values(players)) { p.games.sort((a, b) => new Date(b.date) - new Date(a.date)); p.games = p.games.slice(0, 10); }
    const margins = done.slice(0, 10).map((e) => {
      const cs = e.competitions[0].competitors;
      const m = cs.find((c) => String(c.team.id) === String(teamId)), o = cs.find((c) => String(c.team.id) !== String(teamId));
      return num(m.score) - num(o.score);
    }).filter(Number.isFinite);
    return { players, margins, checked: done.length, loaded: sums.filter(Boolean).length };
  });
}

// Player prop lines for one game from The Odds API (cached 15 min to save credits)
function oddsFor(homeName, awayName, key) {
  return memo(`odds${homeName}${awayName}`, 15 * 60e3, async () => {
    const evs = await j(`https://api.the-odds-api.com/v4/sports/basketball_nba/events?apiKey=${key}`);
    const ev = evs.find((e) => [nick(e.home_team), nick(e.away_team)].includes(nick(homeName)) && [nick(e.home_team), nick(e.away_team)].includes(nick(awayName)));
    if (!ev) return null;
    const mk = process.env.ODDS_MARKETS || "player_points,player_rebounds,player_assists,player_points_rebounds_assists,player_points_assists,player_points_rebounds,player_threes,spreads";
    return j(`https://api.the-odds-api.com/v4/sports/basketball_nba/events/${ev.id}/odds?apiKey=${key}&regions=us&markets=${mk}&oddsFormat=american`);
  });
}
module.exports = { j, SB, norm, nick, teamLogs, oddsFor };
