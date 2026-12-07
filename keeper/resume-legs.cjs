// resume-legs.cjs — finish a Diligence Race whose group was created on-chain
// but whose legs were never attached because the first create-race.cjs run
// died waiting for websocket confirmation (VM egress proxy breaks wss;
// the group-init tx itself FINALIZED on-chain).
//
// Resumes from the verified on-chain group — does NOT create a new group.
// Group (verified 7 Des 08:0x WIB):
//   groupId 106594898905490, groupPda GGvdyUC2isSERhkFvqzh3rNySogir4ZJb44nZt8PPN8s
//   startTs 1796605450, endTs 1796609049, createTx 2Et3DBeW34asJDYvCGjsJwyiViidmiQi4cSJg6TCatt3KVg936bijYVYQgDqJup6nF67Z1CavsdNFcvzKFk7CDDi
//
// Each leg bundle (initializeMarket + depositLiquidity 50 mUSDC +
// attachLegToGroup) is sent via sendRawTransaction and confirmed by POLLING
// getSignatureStatuses — never by websocket subscription.
//
// Usage: node keeper/resume-legs.cjs
// Env: WALLET, RPC_URL, RACES_JSON (same defaults as create-race.cjs)

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  ComputeBudgetProgram,
  LAMPORTS_PER_SOL,
} = require("@solana/web3.js");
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
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

const RACE_ID = "quantum-crash-race-1";
const RACE_NAME = "Aset mana yang pulih duluan dari quantum crash?";
const RACE_THEME = "quantum-crash";
const DURATION_SECS = 3600;
const BUDGET_PER_LEG_USDC = 50;
const LEG_SYMBOLS = ["BTC", "SOL", "ETH"];
const RULE =
  "Pemenang = % kenaikan harga tertinggi dari harga awal race ke harga saat race berakhir, dibaca dari oracle Pyth. " +
  "Harga awal dicatat saat race dibuat. Seri (selisih < 0,01%) \u2192 leg dengan indeks terendah menang.";
const GROUP_ID = 106594898905490;
const GROUP_PDA = new PublicKey("GGvdyUC2isSERhkFvqzh3rNySogir4ZJb44nZt8PPN8s");
const START_TS = 1796605450;
const END_TS = 1796609049;
const GROUP_TX =
  "2Et3DBeW34asJDYvCGjsJwyiViidmiQi4cSJg6TCatt3KVg936bijYVYQgDqJup6nF67Z1CavsdNFcvzKFk7CDDi";

function loadWallet() {
  if (!fs.existsSync(WALLET_FILE)) {
    throw new Error(`wallet file not found: ${WALLET_FILE}`);
  }
  const secret = Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8")));
  return Keypair.fromSecretKey(secret);
}

async function usdcBalance(conn, owner) {
  const ata = getAssociatedTokenAddressSync(USDC_MINT, owner);
  try {
    return Number((await conn.getTokenAccountBalance(ata)).value.uiAmount);
  } catch {
    return 0;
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

function buildRaceEntry({ groupId, groupPda, legMarketIds, legMarkets, startPrices, priceSource, startTs, endTs, createTx, recovery }) {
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
        memo: null,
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
    createTx: createTx || null,
    recovery: recovery || null,
  };
}

async function main() {
  const conn = new Connection(RPC_URL, "confirmed");
  const kp = loadWallet();
  console.log(`keeper wallet ${kp.publicKey.toBase58()}`);

  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);

  // Verify the group really exists on-chain before spending anything.
  const group = await client.fetchGroup(GROUP_PDA);
  if (!group) throw new Error(`group ${GROUP_PDA.toBase58()} NOT found on-chain — aborting, nothing sent.`);
  console.log(`group found on-chain: groupId=${GROUP_ID} legs=${group.legCount ?? "?"} startTs=${START_TS} endTs=${END_TS} (${new Date(END_TS * 1000).toISOString()})`);

  const sol = await conn.getBalance(kp.publicKey);
  const usdc = await usdcBalance(conn, kp.publicKey);
  console.log(`balances: ${(sol / LAMPORTS_PER_SOL).toFixed(3)} SOL · ${usdc} mUSDC`);
  if (sol < 0.05 * LAMPORTS_PER_SOL) throw new Error("insufficient SOL for fees");
  if (usdc < BUDGET_PER_LEG_USDC * 3) throw new Error("insufficient mUSDC for 3 legs");

  const now = Math.floor(Date.now() / 1000);
  console.log(`now=${now} (${new Date(now * 1000).toISOString()}), ${END_TS - now}s left in race window`);
  if (END_TS - now < 120) throw new Error("less than 2 minutes left before endTs — aborting, legs would be useless.");

  const { prices: startPrices, priceSource } = await readStartPrices();
  console.log(`Start prices re-read at leg-attach time (${priceSource}):`);
  for (const p of startPrices) {
    console.log(`  ${p.symbol} $${p.price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (publish ${p.publishTimeIso})`);
  }

  const legBps = Math.floor(1e4 / LEG_SYMBOLS.length);
  const legMarketIds = [];
  const legMarkets = [];
  for (let i = 0; i < LEG_SYMBOLS.length; i++) {
    const marketId = crypto.randomInt(0, 281474976710655); // 48-bit id, same range as SDK randomU48()
    const market = client.marketPda(marketId);
    const legName = LEG_SYMBOLS[i];
    console.log(`leg ${i} ${legName}: marketId=${marketId} market=${market.toBase58()}`);
    const sig = await sendIxsPolling(conn, kp, [
      ComputeBudgetProgram.setComputeUnitLimit({ units: 1400000 }),
      await client.ix.initializeMarket({
        authority: kp.publicKey,
        marketId,
        endTs: END_TS,
        name: legName,
        initialPriceBps: legBps,
      }),
      await client.ix.depositLiquidity({
        signer: kp.publicKey,
        market,
        amount: BUDGET_PER_LEG_USDC * 1e6,
      }),
      await client.ix.attachLegToGroup({ authority: kp.publicKey, group: GROUP_PDA, market, legIndex: i }),
    ]);
    // Verify the leg market exists on-chain (covers the polling-timeout case too).
    const m = await client.fetchMarket(market);
    if (!m) throw new Error(`leg ${i} market ${market.toBase58()} NOT fetchable after tx ${sig} — aborting, check before retrying.`);
    console.log(`  leg ${i} market live on-chain (tx ${sig})`);
    legMarketIds.push(marketId);
    legMarkets.push(market.toBase58());
  }

  const recovery = {
    reason: "group-init tx finalized on-chain but create-race.cjs died on websocket confirmation (VM egress proxy breaks wss); legs attached by resume-legs.cjs with poll-based confirmation",
    groupTx: GROUP_TX,
    startPricesReadAt: new Date().toISOString(),
    startPricesNote: "start prices were re-read at leg-attach time, ~14 min after on-chain startTs, because the original creation-time read was lost when create-race.cjs died; all three legs share the same baseline so the race stays fair, window effectively ~46 min",
  };
  const entry = buildRaceEntry({
    groupId: GROUP_ID,
    groupPda: GROUP_PDA.toBase58(),
    legMarketIds,
    legMarkets,
    startPrices,
    priceSource,
    startTs: START_TS,
    endTs: END_TS,
    createTx: GROUP_TX,
    recovery,
  });

  let data = { version: 1, updatedAt: new Date().toISOString(), races: [] };
  if (fs.existsSync(RACES_PATH)) data = JSON.parse(fs.readFileSync(RACES_PATH, "utf8"));
  if (!Array.isArray(data.races)) data.races = [];
  data.races.push(entry);
  data.updatedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(RACES_PATH), { recursive: true });
  const tmp = `${RACES_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n");
  fs.renameSync(tmp, RACES_PATH);
  console.log(`Race ${RACE_ID} live. Wrote ${RACES_PATH}.`);
  console.log(`Open: https://pm-amm-devnet.vercel.app/market/${legMarketIds[0]} (first leg)`);
}

main().catch((e) => {
  console.error(`ERROR: ${e.message}`);
  process.exit(1);
});
