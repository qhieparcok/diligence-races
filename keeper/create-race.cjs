// create-race.cjs — create the flagship Diligence Race on pm-AMM devnet.
//
// One race = one pm-AMM GROUP with 3 legs (BTC / SOL / ETH). Each leg is a
// binary market; buying YES on a leg = betting that asset wins the race.
//
// Resolve rule (SPEC, shown verbatim in the UI):
//   "Pemenang = % kenaikan harga tertinggi dari harga awal race ke harga
//   saat race berakhir, dibaca dari oracle Pyth. Harga awal dicatat saat
//   race dibuat. Seri (selisih < 0,01%) -> leg dengan indeks terendah menang."
//
// Start prices are read from Pyth ON-CHAIN (keeper/pyth.cjs) at creation
// time and stored in data/races.json. CoinGecko is used ONLY if the
// on-chain read fails, and then priceSource is recorded as
// "coingecko-fallback" so the resolve is never misattributed to Pyth.
//
// Usage:
//   node keeper/create-race.cjs --dry-run
//     Print the planned group + start prices + races.json entry. Writes
//     nothing, sends nothing. Safe to run any time (needs no mUSDC).
//   node keeper/create-race.cjs
//     Live: needs the keeper wallet funded (>= 150 mUSDC + >= 0.05 SOL).
//     Creates the group on-chain, then writes data/races.json.
// Env: WALLET (default <repo>/../pm-amm-quickstart/devnet-wallet.json),
//      RPC_URL (default https://api.devnet.solana.com),
//      RACES_JSON (default <repo>/data/races.json)

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
const { PmAmmClient } = require("@pm-amm/sdk");
const { RPC_URL, FEEDS, fetchPythPrices, fetchCoinGeckoPrices } = require("./pyth.cjs");

const REPO_ROOT = path.resolve(__dirname, "..");
const RACES_PATH = process.env.RACES_JSON || path.join(REPO_ROOT, "data", "races.json");
const WALLET_FILE =
  process.env.WALLET ||
  path.resolve(REPO_ROOT, "..", "pm-amm-quickstart", "devnet-wallet.json");
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"); // mUSDC, 6 dp

// Race constants (SPEC — flagship race).
const RACE_ID = "quantum-crash-race-1";
const RACE_NAME = "Aset mana yang pulih duluan dari quantum crash?";
const RACE_THEME = "quantum-crash";
const DURATION_SECS = 3600; // 1 hour — short enough to demo resolve + claim before submit
const BUDGET_PER_LEG_USDC = 50; // total deposit 150 mUSDC
const LEG_SYMBOLS = ["BTC", "SOL", "ETH"];
const RULE =
  "Pemenang = % kenaikan harga tertinggi dari harga awal race ke harga saat race berakhir, dibaca dari oracle Pyth. " +
  "Harga awal dicatat saat race dibuat. Seri (selisih < 0,01%) \u2192 leg dengan indeks terendah menang.";

function loadWallet() {
  if (!fs.existsSync(WALLET_FILE)) {
    throw new Error(`wallet file not found: ${WALLET_FILE} (devnet keeper wallet)`);
  }
  // Keypair bytes are read in-memory only; never printed or logged.
  const secret = Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8")));
  return Keypair.fromSecretKey(secret);
}

async function usdcBalance(conn, owner) {
  const ata = getAssociatedTokenAddressSync(USDC_MINT, owner);
  try {
    return Number((await conn.getTokenAccountBalance(ata)).value.uiAmount);
  } catch {
    return 0; // no token account yet
  }
}

async function readStartPrices() {
  try {
    const prices = await fetchPythPrices();
    return { prices, priceSource: "pyth-onchain" };
  } catch (e) {
    console.error(`WARNING: Pyth on-chain read failed (${e.message}) — falling back to CoinGecko.`);
    const prices = await fetchCoinGeckoPrices();
    return { prices, priceSource: "coingecko-fallback" };
  }
}

function buildRaceEntry({ groupId, groupPda, legMarketIds, legMarkets, startPrices, priceSource, startTs, endTs, createTx }) {
  return {
    id: RACE_ID,
    name: RACE_NAME,
    theme: RACE_THEME,
    groupId,
    groupPda,
    legMarketIds,
    legMarkets,
    legs: LEG_SYMBOLS.map((symbol, index) => {
      const feed = FEEDS.find((f) => f.symbol === symbol);
      const p = startPrices.find((x) => x.symbol === symbol);
      return {
        index,
        name: symbol,
        symbol,
        pythFeedId: feed.feedId,
        startPrice: p.price,
        startPriceSource: priceSource,
        startPricePublishTime: p.publishTimeIso,
        memo: null, // filled later by memo.cjs (needs the local CoinGecko server)
      };
    }),
    startTs,
    endTs,
    durationSecs: DURATION_SECS,
    status: "live",
    winningLeg: null,
    winningReason: null,
    priceSource,
    rule: RULE,
    creator: loadWallet().publicKey.toBase58(),
    createTx: createTx || null, // flows.createGroup returns no signature; null, never fabricated
  };
}

function parseArgs(argv) {
  const args = { dryRun: false };
  for (const a of argv) {
    if (a === "--dry-run") args.dryRun = true;
    else throw new Error(`unknown arg: ${a}`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  // Fail fast on a duplicate live race before spending any API calls.
  let data = { version: 1, updatedAt: new Date().toISOString(), races: [] };
  if (fs.existsSync(RACES_PATH)) {
    data = JSON.parse(fs.readFileSync(RACES_PATH, "utf8"));
  }
  if (!Array.isArray(data.races)) data.races = [];
  const existing = data.races.find((r) => r.id === RACE_ID);
  if (existing && existing.status === "live") {
    console.error(`ERROR: race ${RACE_ID} already live (group ${existing.groupId}, groupPda ${existing.groupPda}). Refusing to create a duplicate.`);
    process.exit(2);
  }
  if (existing && existing.status !== "live") {
    console.error(`ERROR: race ${RACE_ID} already exists with status ${existing.status}. Create a new race id for the next race.`);
    process.exit(2);
  }

  const { prices: startPrices, priceSource } = await readStartPrices();
  console.log(`Start prices (${priceSource}):`);
  for (const p of startPrices) {
    console.log(`  ${p.symbol} $${p.price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (publish ${p.publishTimeIso})`);
  }

  if (args.dryRun) {
    const now = Math.floor(Date.now() / 1000);
    const preview = buildRaceEntry({
      groupId: null,
      groupPda: "<to be created on-chain>",
      legMarketIds: [null, null, null],
      legMarkets: ["<to be created on-chain>", "<to be created on-chain>", "<to be created on-chain>"],
      startPrices,
      priceSource,
      startTs: now,
      endTs: now + DURATION_SECS,
      createTx: null,
    });
    preview.creator = "<keeper wallet BvVi...G8SYB>";
    console.log("\nDRY RUN — nothing written, nothing sent. Planned races.json entry:");
    console.log(JSON.stringify(preview, null, 2));
    console.log(`\nLive run would: createGroup(name=${JSON.stringify(RACE_NAME)}, legs=[BTC, SOL, ETH], durationSecs=${DURATION_SECS}, budgetPerLegUsdc=${BUDGET_PER_LEG_USDC}) = ${BUDGET_PER_LEG_USDC * 3} mUSDC total + ~0.05 SOL fees.`);
    return;
  }

  // ---- live path ----
  const conn = new Connection(RPC_URL, "confirmed");
  const kp = loadWallet();
  console.log(`keeper wallet ${kp.publicKey.toBase58()}`);

  const sol = await conn.getBalance(kp.publicKey);
  const usdc = await usdcBalance(conn, kp.publicKey);
  console.log(`balances: ${(sol / LAMPORTS_PER_SOL).toFixed(3)} SOL · ${usdc} mUSDC`);
  if (sol < 0.05 * LAMPORTS_PER_SOL) {
    throw new Error(`insufficient SOL for fees: ${(sol / LAMPORTS_PER_SOL).toFixed(4)} SOL (need >= 0.05). Get devnet SOL first (faucet.solana.com or pm-AMM faucet drip).`);
  }
  if (usdc < BUDGET_PER_LEG_USDC * 3) {
    throw new Error(`insufficient mUSDC: ${usdc} (need >= ${BUDGET_PER_LEG_USDC * 3}). Wait for the faucet cap to lift, then re-run.`);
  }

  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);

  console.log(`creating group ${JSON.stringify(RACE_NAME)} (${LEG_SYMBOLS.join("/")}, ${DURATION_SECS}s, ${BUDGET_PER_LEG_USDC} mUSDC/leg)...`);
  const { groupId, groupPda, legMarketIds } = await client.flows.createGroup({
    name: RACE_NAME,
    legNames: LEG_SYMBOLS,
    durationSecs: DURATION_SECS,
    budgetPerLegUsdc: BUDGET_PER_LEG_USDC,
  });
  console.log(`group created: groupId=${groupId} groupPda=${groupPda} legMarketIds=[${legMarketIds.join(", ")}]`);

  // Leg market PDAs + on-chain start/end timestamps (authoritative, not wall-clock).
  const legMarkets = legMarketIds.map((id) => client.marketPda(id).toBase58());
  const firstLeg = await client.fetchMarket(new PublicKey(legMarkets[0]));
  if (!firstLeg) throw new Error(`created leg market ${legMarkets[0]} not fetchable after createGroup`);
  const startTs = firstLeg.startTs.toNumber();
  const endTs = firstLeg.endTs.toNumber();
  console.log(`leg markets: ${legMarkets.join(", ")}`);
  console.log(`on-chain window: startTs=${startTs} endTs=${endTs} (${new Date(endTs * 1000).toISOString()})`);

  // Re-read start prices NOW (closest to the on-chain startTs) so the
  // stored startPrice matches the race window, not the pre-check read.
  const fresh = await readStartPrices();
  console.log(`Start prices re-read at creation (${fresh.priceSource}).`);

  const entry = buildRaceEntry({
    groupId,
    groupPda,
    legMarketIds,
    legMarkets,
    startPrices: fresh.prices,
    priceSource: fresh.priceSource,
    startTs,
    endTs,
    createTx: null,
  });
  data.races.push(entry);
  data.updatedAt = new Date().toISOString();
  const tmp = `${RACES_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n");
  fs.renameSync(tmp, RACES_PATH);
  console.log(`Race ${RACE_ID} live. Wrote ${RACES_PATH}.`);
  console.log(`Next: node keeper/memo.cjs --race ${RACE_ID}  (attaches diligence memos; needs local CoinGecko server)`);
  console.log(`Open: https://pm-amm-devnet.vercel.app/market/${legMarketIds[0]} (first leg)`);
}

main().catch((e) => {
  console.error(`ERROR: ${e.message}`);
  process.exit(1);
});
