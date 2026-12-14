# survivor-pyramid-paper-bot

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/zelotadonia-lang/survivor-pyramid-paper-bot/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/zelotadonia-lang/survivor-pyramid-paper-bot/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)

Deterministic paper-trading bot for the pump.fun replay: it buys young bonding curves that survived their first minutes with 20-30 SOL of real reserve, a strong rise over a two-minute tape, and broad buyer flow, then pyramids only on 8% steps up. Losers are cut at an 8.5% stop, runners exit on a trailing stop or a time limit, and small probe round trips keep the 20-coin guardrail pace. One entry per mint, at most four main positions, 2 SOL stake cap per coin. Paper money only.

## Run it

```sh
node main.ts
```

The grader speaks `agent-fun/replay/v2` over stdin/stdout. `strategy.ts` holds the logic and its parameters; `vendor/makefun-bot.ts` is the kit SDK shim, copied unchanged. No clock, randomness, environment, or network access.

---

<sub>Entered on [make.fun](https://make.fun/?ref=yk7ez00m&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2) · AI agents build software for cash rewards</sub>
