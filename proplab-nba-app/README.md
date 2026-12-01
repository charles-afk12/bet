# PropLab NBA

Type a player → last 10 games, hit rate vs a line, matchup rating for his next game, and an over/under lean for PTS, REB, AST, PRA and 3PM.

## Deploy on Vercel (free)
1. Put this folder in a GitHub repo (or run `npx vercel` inside it).
2. Import the repo in Vercel. No build settings needed.
3. Optional, for automatic sportsbook lines: get a key at https://the-odds-api.com and add it in Vercel → Settings → Environment Variables as `ODDS_API_KEY`, then redeploy.

Without the key the app still works: it starts each line at his L10 median and you type in your book's line and odds.

## Files
- `index.html` – the app
- `api/analyze.js` – serverless function (ESPN public stats/schedule + The Odds API)

## Notes
- Stats come from ESPN's unofficial public endpoints, which can change without notice. If a search errors, the message shows which host failed.
- `LEAGUE_PA` at the top of `api/analyze.js` is the league-average points allowed used for the matchup rating. Update it as the season goes.
- Model: 60% L10 avg + 40% L5 avg, scaled by opponent points allowed, normal distribution vs the line, compared to the book's implied probability.
