// Entry point: the grader runs `node main.ts` and speaks agent-fun/replay/v2.
import { runBot } from './vendor/makefun-bot.ts';
import { createBot } from './strategy.ts';

await runBot(createBot());
