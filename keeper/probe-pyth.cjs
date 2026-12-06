// probe-pyth.cjs — verify the three Pyth PriceUpdateV2 accounts (SOL/BTC/ETH)
// still exist on devnet and are fresh, via direct RPC reads.
//
// Usage: node keeper/probe-pyth.cjs [--json]
// Exit 0: all three accounts exist, PDA derivation matches the verified
// addresses, feed_id matches, and every publish_time is < 3600 s old.
// Exit 1: any account missing / mismatched / unparseable / stale (> 1 h).
// A warning (not failure) is printed when any price is > 600 s old.

"use strict";

const { Connection } = require("@solana/web3.js");
const { RPC_URL, fetchPythPrices } = require("./pyth.cjs");

async function main() {
  const jsonOnly = process.argv.includes("--json");
  const conn = new Connection(RPC_URL, "confirmed");
  let prices;
  try {
    prices = await fetchPythPrices(conn);
  } catch (e) {
    console.error(`PROBE FAIL: ${e.message}`);
    process.exit(1);
  }

  const now = Math.floor(Date.now() / 1000);
  let stale = false;
  let old = false;
  const rows = prices.map((p) => {
    if (p.ageSecs > 3600) stale = true;
    if (p.ageSecs > 600) old = true;
    return {
      symbol: p.symbol,
      priceUsd: p.price,
      confUsd: p.conf,
      exponent: p.exponent,
      publishTime: p.publishTimeIso,
      ageSecs: p.ageSecs,
      account: p.account,
      source: p.source,
    };
  });

  if (jsonOnly) {
    console.log(JSON.stringify({ checkedAt: new Date(now * 1000).toISOString(), rpc: RPC_URL, feeds: rows }, null, 2));
  } else {
    console.log(`Pyth on-chain probe — devnet RPC ${RPC_URL}`);
    console.log(`checked at ${new Date(now * 1000).toISOString()}`);
    for (const r of rows) {
      console.log(
        `  ${r.symbol.padEnd(3)} $${r.priceUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` +
          `  ±$${r.confUsd.toFixed(4)}  publish ${r.publishTime}  age ${r.ageSecs}s  (${r.source})`,
      );
      console.log(`      account ${r.account}`);
    }
  }
  if (stale) {
    console.error("PROBE FAIL: at least one feed is > 3600 s old — Pyth devnet feed may be dead.");
    process.exit(1);
  }
  if (old) {
    console.error("WARNING: at least one feed is > 600 s old (still usable, but not fresh).");
  }
  console.log("PROBE OK: all 3 Pyth accounts exist, parse, and are fresh enough.");
}

main().catch((e) => {
  console.error(`PROBE FAIL: ${e.message}`);
  process.exit(1);
});
