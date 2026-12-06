// GET /api/slate -> upcoming NBA games for the next few days
const { j, SB } = require("./_lib");
module.exports = async (req, res) => {
  try {
    const fmt = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d).replace(/-/g, "");
    const days = [0, 1, 2].map((i) => fmt(new Date(Date.now() + i * 864e5)));
    const sbs = await Promise.all(days.map((d) => j(`${SB}/scoreboard?dates=${d}`).catch(() => ({ events: [] }))));
    const games = [], seen = new Set();
    for (const sb of sbs)
      for (const e of sb.events || []) {
        if (seen.has(e.id)) continue;
        seen.add(e.id);
        const c = e.competitions[0];
        if (c.status.type.state !== "pre") continue;
        const t = (x) => ({ id: x.team.id, abbr: x.team.abbreviation, name: x.team.displayName });
        games.push({ id: e.id, date: e.date, home: t(c.competitors.find((x) => x.homeAway === "home")), away: t(c.competitors.find((x) => x.homeAway === "away")) });
      }
    games.sort((a, b) => new Date(a.date) - new Date(b.date));
    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
    res.json({ games });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
