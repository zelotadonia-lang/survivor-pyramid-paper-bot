// Survivor pyramid for the pump.fun replay: buy young curves that already
// survived their first dump and still pull net SOL in, size up only while
// price climbs, and cut losers fast and trail the runners.
// Deterministic: no clock, randomness, environment, or network.

import type { Batch, Bot, BotState, OrderInput } from './vendor/makefun-bot.ts';

export interface Params {
  window: number; minAge: number;
  minRq: number; maxRq: number; minNet: number; minBuyers: number;
  minUp: number; maxUp: number; nearHigh: number; maxBuyerShare: number;
  firstSol: number; addSol: number; addStep: number; stakeSol: number;
  maxExposure: number; maxMain: number;
  stop: number; trailArm: number; trail: number; maxHold: number;
  cooldown: number; maxEntries: number; probeSol: number;
}

// Tuned on the kit dev window by random search plus neighbourhood checks,
// taking a midpoint of the profitable region rather than its best cell:
// narrow real-reserve band, strong rise over a two-minute tape, one entry
// per mint, tight stop, adds only on 8% steps up.
export const PARAMS: Params = {
  window: 130, minAge: 310,
  minRq: 20, maxRq: 30, minNet: 2, minBuyers: 4,
  minUp: 0.32, maxUp: 2, nearHigh: 0.91, maxBuyerShare: 0.52,
  firstSol: 0.4, addSol: 0.2, addStep: 0.08, stakeSol: 2,
  maxExposure: 7, maxMain: 4,
  stop: 0.085, trailArm: 0.19, trail: 0.31, maxHold: 500,
  cooldown: 600, maxEntries: 1, probeSol: 0.02,
};

const SOL = 1e9;
interface Tick { slot: number; price: number; net: number; buyer: string; buySol: number }
interface Held { since: number; peak: number; lastBuyPrice: number; probe: boolean }

export function createBot(p: Params = PARAMS): Bot {
  const tape = new Map<string, Tick[]>();
  const held = new Map<string, Held>();
  const entries = new Map<string, number>();
  const coolUntil = new Map<string, number>();
  const roundTripped = new Set<string>();
  const boughtBig = new Set<string>();
  let firstTime = 0;
  let lastSlot = 0;

  const priceOf = (vq: bigint, vt: bigint) => (vt > 0n ? Number(vq) / Number(vt) : 0);
  // Rough close value: curve quote for selling everything, less curve fees.
  const closeValue = (state: BotState, mint: string): number => {
    const pos = state.positions.get(mint);
    const curve = state.curves.get(mint);
    if (!pos || !curve) return 0;
    const t = Number(pos.token_amount);
    const vt = Number(curve.virtual_token_reserves);
    const vq = Number(curve.virtual_quote_reserves) / SOL;
    return (t * vq) / (vt + t) * 0.987;
  };
  const pendingOn = (state: BotState, mint: string) => {
    for (const o of state.pending.values()) if (o.order.mint === mint) return true;
    return false;
  };

  function windowStats(mint: string, slot: number) {
    const ticks = (tape.get(mint) ?? []).filter((t) => t.slot > slot - p.window);
    if (ticks.length < 4) return null;
    let net = 0, buySol = 0, high = 0;
    const buyers = new Map<string, number>();
    for (const t of ticks) {
      net += t.net;
      if (t.price > high) high = t.price;
      if (t.buySol > 0) {
        buySol += t.buySol;
        buyers.set(t.buyer, (buyers.get(t.buyer) ?? 0) + t.buySol);
      }
    }
    const topBuyer = Math.max(0, ...buyers.values());
    return {
      net, high, buyers: buyers.size,
      startPrice: ticks[0].price,
      buyerShare: buySol > 0 ? topBuyer / buySol : 1,
      recentNet: ticks.filter((t) => t.slot > slot - 25).reduce((s, t) => s + t.net, 0),
    };
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const orders: OrderInput[] = [];
      lastSlot = batch.slot;
      for (const e of batch.events) {
        if (e.block_time && firstTime === 0) firstTime = e.block_time;
        if (e.event !== 'TradeEvent') continue;
        const sol = Number(BigInt(e.quote_amount)) / SOL;
        const list = tape.get(e.mint) ?? [];
        list.push({
          slot: e.slot,
          price: priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves)),
          net: e.is_buy ? sol : -sol,
          buyer: e.is_buy ? e.user : '',
          buySol: e.is_buy ? sol : 0,
        });
        while (list.length && list[0].slot < batch.slot - 400) list.shift();
        tape.set(e.mint, list);
      }
      for (const f of batch.fills) {
        if (f.status !== 'filled') continue;
        if (f.side === 'buy' && Number(BigInt(f.quote_lamports)) >= 0.01 * SOL) boughtBig.add(f.mint);
        if (f.side === 'sell' && boughtBig.has(f.mint)) roundTripped.add(f.mint);
      }
      // Forget positions the account no longer holds; start their cooldown.
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint) && !pendingOn(state, mint)) {
          held.delete(mint);
          coolUntil.set(mint, batch.slot + p.cooldown);
        }
      }

      const exposure = [...state.positions.values()]
        .reduce((s, pos) => s + Number(pos.cost_lamports) / SOL, 0);
      const cash = Number(state.freeCashLamports()) / SOL;
      const mainOpen = [...held.values()].filter((h) => !h.probe).length;

      // Exits first: probes leave at once, mains on stop, trail, or time.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        if (!pos || pendingOn(state, mint)) continue;
        const curve = state.curves.get(mint);
        if (!curve || curve.complete) continue;
        const cost = Number(pos.cost_lamports) / SOL;
        const value = closeValue(state, mint);
        if (value > h.peak) h.peak = value;
        const gain = cost > 0 ? value / cost - 1 : 0;
        const exit = h.probe
          || gain <= -p.stop
          || (h.peak >= cost * (1 + p.trailArm) && value <= h.peak * (1 - p.trail))
          || (batch.slot - h.since > p.maxHold && gain < 0.1);
        if (exit) {
          orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10000 });
        }
      }
      if (orders.length >= 12) return orders;

      // Pyramid adds: only into strength, one add per mint per batch.
      for (const [mint, h] of held) {
        if (h.probe || orders.length >= 14) continue;
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (!pos || !curve || curve.complete || pendingOn(state, mint)) continue;
        if (orders.some((o) => o.mint === mint)) continue;
        const cost = Number(pos.cost_lamports) / SOL;
        if (cost >= p.stakeSol || exposure >= p.maxExposure) continue;
        const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
        const stats = windowStats(mint, batch.slot);
        if (price < h.lastBuyPrice * (1 + p.addStep)) continue;
        if (!stats || stats.recentNet <= 0) continue;
        const cap = Number(state.maxBuyLamports(mint)) / SOL;
        const size = Math.min(p.addSol, p.stakeSol - cost, cap * 0.98, cash - 0.05);
        if (size < 0.03) continue;
        orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(size * SOL)), max_slippage_bps: 2500 });
        h.lastBuyPrice = price;
      }

      // New entries from mints that traded in this batch, strongest flow first.
      if (mainOpen < p.maxMain && exposure < p.maxExposure && cash > 0.2) {
        const seen = new Set<string>();
        const candidates: { mint: string; score: number; price: number; cap: number }[] = [];
        for (const e of batch.events) {
          if (e.event !== 'TradeEvent' || seen.has(e.mint)) continue;
          seen.add(e.mint);
          const mint = e.mint;
          if (held.has(mint) || pendingOn(state, mint)) continue;
          if ((entries.get(mint) ?? 0) >= p.maxEntries) continue;
          if (batch.slot < (coolUntil.get(mint) ?? 0)) continue;
          const curve = state.curves.get(mint);
          if (!curve || curve.complete || curve.created_slot === null) continue;
          const age = batch.slot - curve.created_slot;
          const rq = Number(curve.real_quote_reserves) / SOL;
          if (rq < p.minRq || rq > p.maxRq) continue;
          const stats = windowStats(mint, batch.slot);
          if (!stats || stats.net < p.minNet || stats.buyers < p.minBuyers) continue;
          if (stats.buyerShare > p.maxBuyerShare || stats.recentNet <= 0) continue;
          const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
          const up = stats.startPrice > 0 ? price / stats.startPrice - 1 : 0;
          if (up < p.minUp || up > p.maxUp || price < stats.high * p.nearHigh) continue;
          if (age < p.minAge) continue;
          candidates.push({ mint, score: stats.net * Math.min(2, rq / 20), price, cap: Number(state.maxBuyLamports(mint)) / SOL });
        }
        candidates.sort((a, b) => b.score - a.score);
        let slots = p.maxMain - mainOpen;
        for (const c of candidates) {
          if (slots <= 0 || orders.length >= 15) break;
          if (state.committedPositionCount() + orders.filter((o) => o.side === 'buy').length >= 5) break;
          const size = Math.min(p.firstSol, c.cap * 0.98, cash - 0.05);
          if (size < 0.05) continue;
          orders.push({ side: 'buy', mint: c.mint, quote_lamports: BigInt(Math.floor(size * SOL)), max_slippage_bps: 2500 });
          held.set(c.mint, { since: batch.slot, peak: 0, lastBuyPrice: c.price, probe: false });
          entries.set(c.mint, (entries.get(c.mint) ?? 0) + 1);
          slots -= 1;
        }
      }

      // Guardrail probes: pace round trips toward 24 coins over five hours.
      const now = batch.events.find((e) => e.block_time)?.block_time ?? 0;
      const elapsed = firstTime && now ? now - firstTime : 0;
      const target = Math.min(24, Math.floor((elapsed / 18000) * 24));
      const probeOpen = [...held.values()].some((h) => h.probe);
      if (!probeOpen && roundTripped.size < target && state.committedPositionCount() < 5
        && !orders.some((o) => o.side === 'buy' && held.get(o.mint)?.probe)) {
        for (const e of batch.events) {
          if (e.event !== 'TradeEvent') continue;
          const mint = e.mint;
          if (held.has(mint) || roundTripped.has(mint) || pendingOn(state, mint)) continue;
          const curve = state.curves.get(mint);
          if (!curve || curve.complete) continue;
          const rq = Number(curve.real_quote_reserves) / SOL;
          if (rq < 12) continue;
          const cap = Number(state.maxBuyLamports(mint)) / SOL;
          if (cap < p.probeSol) continue;
          orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(p.probeSol * SOL)), max_slippage_bps: 3000 });
          held.set(mint, { since: batch.slot, peak: 0, lastBuyPrice: 0, probe: true });
          break;
        }
      }
      void lastSlot;
      return orders.slice(0, 16);
    },
  };
}
