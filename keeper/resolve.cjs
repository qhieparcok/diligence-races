// resolve.cjs — resolve ended Diligence Races from on-chain Pyth prices.
//
// Rule (SPEC): winner = highest % price increase from the race start price
// to the price at endTs, read from the Pyth oracle. Tie (difference
// < 0.01%) -> lowest-index leg wins. Prices are read from Pyth ON-CHAIN
// (keeper/pyth.cjs); CoinGecko is used ONLY if the on-chain read fails,
// and then the source is recorded in winningReason + priceSource so the
// resolve is never misattributed to Pyth.
//
// Usage:
//   node keeper/resolve.cjs --dry-run [--race <id>]
//     Print the winner + reasoning for every ended, unresolved race.
//     Writes nothing, sends nothing.
//   node keeper/resolve.cjs [--race <id>]
//     Live: resolveGroup on-chain (creator authority), then update
//     data/races.json (status resolved, winningLeg, winningReason).
//   node keeper/resolve.cjs --force [--race <id>]
//     Also resolve races whose endTs has not passed yet, or re-resolve an
//     already-resolved race (re-resolve only updates the record if the
//     winner is unchanged; a changed winner is refused — investigate first).
// Env: WALLET, RPC_URL, RACES_JSON (same defaults as create-race.cjs)

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { Connection, Keypair, PublicKey, Transaction, ComputeBudgetProgram } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const { RPC_URL, fetchPythPrices, fetchCoinGeckoPrices } = require("./pyth.cjs");

const REPO_ROOT = path.resolve(__dirname, "..");
const RACES_PATH = process.env.RACES_JSON || path.join(REPO_ROOT, "data", "races.json");
const WALLET_FILE =
  process.env.WALLET ||
  path.resolve(REPO_ROOT, "..", "pm-amm-quickstart", "devnet-wallet.json");
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

const TIE_THRESHOLD_PCT = 0.01; // SPEC: selisih < 0,01% -> indeks terendah menang

function loadWallet() {
  if (!fs.existsSync(WALLET_FILE)) {
    throw new Error(`wallet file not found: ${WALLET_FILE}`);
  }
  // Keypair bytes are read in-memory only; never printed or logged.
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"))));
}

// Poll-based confirmation (verbatim from resume-legs.cjs): the VM egress
// proxy breaks websocket subscriptions, so provider.sendAndConfirm (used by
// client.sendIxs) can die AFTER the tx finalizes. Never use it here.
async function confirmByPolling(conn, sig, timeoutMs = 90000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const r = await conn.getSignatureStatuses([sig]);
    const st = r.value[0];
    if (st) {
      if (st.err) throw new Error(`tx ${sig} failed on-chain: ${JSON.stringify(st.err)}`);
      if (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized") {
        return st;
      }
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  return null;
}

async function sendIxsPolling(conn, kp, ixs) {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = kp.publicKey;
  tx.recentBlockhash = (await conn.getLatestBlockhash("confirmed")).blockhash;
  tx.sign(kp);
  const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false });
  console.log(`  sent ${sig}`);
  const st = await confirmByPolling(conn, sig);
  if (!st) {
    console.log(`  WARNING: ${sig} not confirmed within 90s by polling — checking on-chain state instead of resending.`);
  } else {
    console.log(`  confirmed (${st.confirmationStatus}, slot ${st.slot})`);
  }
  return sig;
}

function parseArgs(argv) {
  const args = { dryRun: false, force: false, race: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--dry-run") args.dryRun = true;
    else if (argv[i] === "--force") args.force = true;
    else if (argv[i] === "--race") args.race = argv[++i];
    else throw new Error(`unknown arg: ${argv[i]}`);
  }
  return args;
}

function pctChange(start, end) {
  return ((end - start) / start) * 100;
}

// Decide the winner from start prices + end prices. Returns
// {winningLeg, changes: [{symbol, start, end, pct}], tie: bool, reason}.
function decideWinner(race, endPrices, priceSource) {
  const changes = race.legs.map((leg) => {
    const p = endPrices.find((x) => x.symbol === leg.symbol);
    if (!p) throw new Error(`no end price for ${leg.symbol}`);
    return { symbol: leg.symbol, index: leg.index, start: leg.startPrice, end: p.price, pct: pctChange(leg.startPrice, p.price) };
  });
  const sorted = [...changes].sort((a, b) => b.pct - a.pct || a.index - b.index);
  const best = sorted[0];
  const second = sorted[1];
  const tie = second && Math.abs(best.pct - second.pct) < TIE_THRESHOLD_PCT;
  // On a tie the lowest-index leg among the tied leaders wins (SPEC).
  let winningLeg = best.index;
  if (tie) {
    const tied = changes.filter((c) => Math.abs(c.pct - best.pct) < TIE_THRESHOLD_PCT);
    winningLeg = Math.min(...tied.map((c) => c.index));
  }
  const winnerChange = changes.find((c) => c.index === winningLeg);
  const winnerName = winnerChange.symbol;
  const others = changes
    .filter((c) => c.index !== winningLeg)
    .map((c) => `${c.symbol} ${c.pct >= 0 ? "+" : ""}${c.pct.toFixed(2)}%`)
    .join(", ");
  const reason =
    `${winnerName} ${winnerChange.pct >= 0 ? "+" : ""}${winnerChange.pct.toFixed(2)}% vs ${others} (${priceSource === "pyth-onchain" ? "Pyth, endTs" : "CoinGecko fallback, endTs"})` +
    (tie ? " — tie (<0.01%), lowest index wins" : "");
  return { winningLeg, changes, tie, reason };
}

async function readEndPrices() {
  try {
    const prices = await fetchPythPrices();
    return { prices, priceSource: "pyth-onchain" };
  } catch (e) {
    console.error(`WARNING: Pyth on-chain read failed (${e.message}) — falling back to CoinGecko.`);
    const prices = await fetchCoinGeckoPrices();
    return { prices, priceSource: "coingecko-fallback" };
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(RACES_PATH)) {
    console.error(`ERROR: ${RACES_PATH} not found — no race has been created yet.`);
    process.exit(2);
  }
  const data = JSON.parse(fs.readFileSync(RACES_PATH, "utf8"));
  const races = (args.race
    ? data.races.filter((r) => r.id === args.race)
    : data.races.filter((r) => r.status === "live" || r.status === "ended"));
  if (races.length === 0) {
    console.log(args.race ? `No race with id ${args.race}.` : "No live/ended races to resolve.");
    return;
  }

  const now = Math.floor(Date.now() / 1000);
  const { prices: endPrices, priceSource } = await readEndPrices();
  console.log(`End prices (${priceSource}, read ${new Date(now * 1000).toISOString()}):`);
  for (const p of endPrices) {
    console.log(`  ${p.symbol} $${p.price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (publish ${p.publishTimeIso})`);
  }

  let client = null;
  let kp = null;
  let conn = null;
  if (!args.dryRun) {
    conn = new Connection(RPC_URL, "confirmed");
    kp = loadWallet();
    const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
    client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
  }

  let wrote = false;
  for (const race of races) {
    const ended = now >= race.endTs;
    if (!ended && !args.force) {
      console.log(`Skipping ${race.id}: ends ${new Date(race.endTs * 1000).toISOString()} (not reached yet).`);
      continue;
    }
    if (race.status === "resolved" && !args.force) {
      console.log(`Skipping ${race.id}: already resolved (winningLeg ${race.winningLeg}). Use --force to re-check.`);
      continue;
    }
    const { winningLeg, changes, tie, reason } = decideWinner(race, endPrices, priceSource);
    console.log(`\n${race.id}:`);
    for (const c of changes) {
      console.log(`  ${c.symbol}: $${c.start.toLocaleString("en-US")} -> $${c.end.toLocaleString("en-US", { maximumFractionDigits: 2 })} = ${c.pct >= 0 ? "+" : ""}${c.pct.toFixed(4)}%`);
    }
    console.log(`  winner: leg ${winningLeg} (${race.legs[winningLeg].symbol})${tie ? " [TIE — lowest index wins]" : ""}`);
    console.log(`  reason: ${reason}`);

    if (args.dryRun) continue;

    if (race.status === "resolved" && race.winningLeg !== winningLeg) {
      console.error(`REFUSING to re-resolve ${race.id}: stored winner leg ${race.winningLeg} != recomputed ${winningLeg}. Investigate before touching on-chain state.`);
      process.exit(3);
    }

    const legMarkets = (race.legMarkets || []).map((m) => (m ? new PublicKey(m) : null));
    const groupPk = new PublicKey(race.groupPda);
    // Idempotency guard: never send a resolve tx to an already-resolved group.
    const pre = await client.fetchGroup(groupPk);
    if (pre && pre.resolved) {
      if (Number(pre.winningLeg) === winningLeg) {
        console.log(`  group already resolved on-chain with same winner (leg ${winningLeg}) — updating races.json only, no tx sent.`);
      } else {
        throw new Error(`group already resolved on-chain with DIFFERENT winner leg ${pre.winningLeg} (recomputed ${winningLeg}) — refusing, investigate.`);
      }
    } else {
      console.log(`  resolving group ${race.groupPda} on-chain (winningLeg ${winningLeg}) via poll-based confirmation...`);
      const headerIx = await client.ix.resolveGroup({
        authority: kp.publicKey,
        group: groupPk,
        winningLeg,
      });
      const legIxs = [];
      for (let i = 0; i < legMarkets.length; i++) {
        if (legMarkets[i]) {
          legIxs.push(await client.ix.resolveGroupLeg({ group: groupPk, market: legMarkets[i], legIndex: i }));
        }
      }
      const resolveSig = await sendIxsPolling(conn, kp, [
        ComputeBudgetProgram.setComputeUnitLimit({ units: 1400000 }),
        headerIx,
        ...legIxs,
      ]);
      console.log(`  resolve tx ${resolveSig} sent.`);
      // Verify on-chain BEFORE marking resolved in races.json.
      const g = await client.fetchGroup(groupPk);
      if (!g || !g.resolved || Number(g.winningLeg) !== winningLeg) {
        throw new Error(`resolve tx ${resolveSig} sent but group not resolved on-chain with leg ${winningLeg} — do NOT mark resolved; check before retrying.`);
      }
      console.log(`  verified on-chain: group resolved, winningLeg ${winningLeg}.`);
      race.resolveTx = resolveSig;
    }

    race.status = "resolved";
    race.winningLeg = winningLeg;
    race.winningReason = reason;
    race.resolvedAt = new Date().toISOString();
    race.endPrices = Object.fromEntries(endPrices.map((p) => [p.symbol, p.price]));
    race.priceSource = priceSource;
    wrote = true;
    console.log(`  ${race.id} marked resolved in races.json.`);
  }

  if (wrote) {
    data.updatedAt = new Date().toISOString();
    const tmp = `${RACES_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n");
    fs.renameSync(tmp, RACES_PATH);
    console.log(`Updated ${RACES_PATH}.`);
  } else if (!args.dryRun) {
    console.log("No races resolved.");
  }
}

main().catch((e) => {
  console.error(`ERROR: ${e.message}`);
  process.exit(1);
});
