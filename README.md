# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/tatata01101995/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/tatata01101995/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Radar: every pre-token protocol in the DefiLlama snapshot, ranked by what its token would be worth if it launched one today. The board covers all 40 watchlist protocols plus 138 more pre-token protocols below the floor (178 rows), with a farm plan for each and a live-token view set aside. Wrapped, staked and bridged products of tokens that already trade are excluded: WBTC is Bitcoin on Ethereum, not a launch candidate.

## The model (radar-2)

Implied value is anchored in what the market already pays, not in a flat multiple:

```
implied = round( tvl_usd x category_multiple x size_taper
                 x (1 + clamp(change_7d, -50, 100) / 100 x 0.4)
                 x (0.7 + min(age_days, 1095) / 1095 x 0.3)
                 x (1 + min(chains - 1, 4) x 0.03) )
```

- **category_multiple**: the median market-cap-to-TVL ratio of live-token protocols in the same category (at least 3 peers), else the whole market's median (0.21x). The dashboard lists every category's multiple and peer count.
- **size_taper**: the multiple tapers as TVL grows past $100M — a very large protocol's token rarely trades at a small one's multiple.
- **growth, maturity, chain breadth**: seven-day TVL change, time listed with no token, and how many chains the protocol runs on.

One function scores every row. No protocol name is special-cased, and no row is hand-picked. Implied value is a model, not a price and not a promise that a token will launch.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Node 22.18 or later, standard library only, no install. `main.ts` reads the sealed snapshot, writes `board.json` (the ranked board), `data.js` (the dashboard's dataset), copies `dashboard/` and `screenshots/` to the output, and writes `dossier.json` with the vendored make.fun library. The run is deterministic: the same snapshot bytes always produce the same output bytes.

## The dashboard

`dashboard/` is a static page with no network: open `out/dashboard/index.html` in a browser. It shows the ranked board (search, category and chain filters, watchlist-only toggle, sorting), a detail panel for every protocol with its model breakdown and farm plan, a live-token view, and the model with its comparables. State lives in the URL hash, so a link opens the same view.

## Files

- `main.ts` — the entrypoint the grader runs.
- `lib/model.ts` — the radar-2 model, the farm plans, the board validation.
- `vendor/makefun-board.ts` — make.fun's dossier library, copied from the kit.
- `dashboard/` — the static page (`index.html`, `app.css`, `app.js`).
- `screenshots/` — the board, a protocol's detail view, and a filtered view.
- `.makefun/owner.json` — the claim file naming the entry's wallet.

---

<sub>Entered on [make.fun](https://make.fun/?ref=jrw26f7h&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
