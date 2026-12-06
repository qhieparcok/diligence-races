// pyth.cjs — shared Pyth price reading for the Diligence Races keeper.
//
// PRIMARY SOURCE (per task brief + SPEC): Pyth PriceUpdateV2 accounts read
// ON-CHAIN via devnet RPC. Hermes REST is NOT used — /v2/updates/price/latest
// answers 401 since 26 Aug 2026 (API key now required) and the pull-model
// accounts are the canonical on-chain source anyway.
//
// Account layout (PriceUpdateV2, pyth-solana-receiver, 133 bytes + possible
// trailing pad):
//   0..8    discriminator
//   8..40   write_authority (Pubkey)
//   40      verification_level (u8)
//   41..73  price_message.feed_id ([u8; 32])   <- verified against expected
//   73..81  price_message.price (i64 LE)
//   81..89  price_message.conf (u64 LE)
//   89..93  price_message.exponent (i32 LE)
//   93..101 price_message.publish_time (i64 LE, unix seconds)
//   101..109 prev_publish_time (i64 LE)
//   109..117 ema_price (i64 LE)
//   117..125 ema_conf (u64 LE)
//   125..133 posted_slot (u64 LE)
// price_usd = price * 10^exponent.
//
// PDA derivation: seeds [shard: u16 LE, feedId: 32 bytes], program
// pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT. Shard 0 for all three feeds.
// The three expected account addresses below were verified live on devnet
// 6 Dec 2026 ~15:03 UTC; the probe re-derives the PDA and FAILS on mismatch.
//
// FALLBACK: CoinGecko /simple/price (keyless). Used ONLY when the on-chain
// read fails, and the source is recorded wherever the price is used
// (winningReason / races.json priceSource) so a resolve is never silently
// attributed to Pyth when it came from CoinGecko.

"use strict";

const { Connection, PublicKey } = require("@solana/web3.js");

const RPC_URL = process.env.RPC_URL || "https://api.devnet.solana.com";
const PYTH_PROGRAM_ID = new PublicKey("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");

// Feed IDs verified via Hermes /v2/price_feeds (SPEC). Account addresses
// verified live on devnet 6 Dec 2026 ~15:03 UTC.
const FEEDS = [
  {
    symbol: "BTC",
    feedId: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
    account: "4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo",
    coingeckoId: "bitcoin",
  },
  {
    symbol: "SOL",
    feedId: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
    account: "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE",
    coingeckoId: "solana",
  },
  {
    symbol: "ETH",
    feedId: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
    account: "42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC",
    coingeckoId: "ethereum",
  },
];

function findPriceUpdatePda(feedIdHex, shard = 0) {
  const shardBuf = Buffer.alloc(2);
  shardBuf.writeUInt16LE(shard, 0);
  const feedBuf = Buffer.from(feedIdHex, "hex");
  const [pda] = PublicKey.findProgramAddressSync(
    [shardBuf, feedBuf],
    PYTH_PROGRAM_ID,
  );
  return pda;
}

function parsePriceUpdateV2(buf, expectedFeedIdHex) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
  if (buf.length < 133) {
    throw new Error(`PriceUpdateV2 account too short: ${buf.length} bytes (expected >= 133)`);
  }
  const feedIdOnChain = buf.subarray(41, 73).toString("hex");
  if (feedIdOnChain !== expectedFeedIdHex.toLowerCase()) {
    throw new Error(
      `feed_id mismatch at offset 41: on-chain ${feedIdOnChain} != expected ${expectedFeedIdHex}`,
    );
  }
  const priceRaw = buf.readBigInt64LE(73);
  const confRaw = buf.readBigUInt64LE(81);
  const exponent = buf.readInt32LE(89);
  const publishTime = Number(buf.readBigInt64LE(93));
  const prevPublishTime = Number(buf.readBigInt64LE(101));
  const emaPriceRaw = buf.readBigInt64LE(109);
  const emaConfRaw = buf.readBigUInt64LE(117);
  const postedSlot = buf.readBigUInt64LE(125);
  const scale = 10 ** exponent; // exponent is negative (e.g. -8)
  const price = Number(priceRaw) * scale;
  const conf = Number(confRaw) * scale;
  const emaPrice = Number(emaPriceRaw) * scale;
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error(`parsed non-positive price: raw=${priceRaw} expo=${exponent}`);
  }
  return {
    price,
    conf,
    exponent,
    publishTime,
    publishTimeIso: new Date(publishTime * 1000).toISOString(),
    prevPublishTime,
    emaPrice,
    emaConf: Number(emaConfRaw) * scale,
    postedSlot: postedSlot.toString(),
    feedId: feedIdOnChain,
  };
}

// Read all three feeds on-chain. Returns [{symbol, account, price, conf,
// exponent, publishTime, publishTimeIso, ageSecs, source: "pyth-onchain"}].
// Throws if ANY feed is missing, has a PDA/feed mismatch, or fails to parse
// — a partial price set must never silently feed a race.
async function fetchPythPrices(connection) {
  const conn = connection || new Connection(RPC_URL, "confirmed");
  const now = Math.floor(Date.now() / 1000);
  const out = [];
  for (const feed of FEEDS) {
    const derived = findPriceUpdatePda(feed.feedId, 0);
    if (derived.toBase58() !== feed.account) {
      throw new Error(
        `PDA mismatch for ${feed.symbol}: derived ${derived.toBase58()} != verified ${feed.account} (shard/feed changed?)`,
      );
    }
    const info = await conn.getAccountInfo(new PublicKey(feed.account), "confirmed");
    if (!info) {
      throw new Error(`Pyth account missing for ${feed.symbol}: ${feed.account}`);
    }
    const parsed = parsePriceUpdateV2(info.data, feed.feedId);
    out.push({
      symbol: feed.symbol,
      account: feed.account,
      feedId: feed.feedId,
      ...parsed,
      ageSecs: now - parsed.publishTime,
      source: "pyth-onchain",
    });
  }
  return out;
}

// Keyless fallback — CoinGecko /simple/price. Returns the same shape minus
// on-chain fields; publishTime is the fetch time (NOT an oracle timestamp)
// and source is "coingecko-fallback" so callers must record it honestly.
async function fetchCoinGeckoPrices() {
  const ids = FEEDS.map((f) => f.coingeckoId).join(",");
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd`;
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`CoinGecko /simple/price -> HTTP ${res.status}`);
  const body = await res.json();
  const now = Math.floor(Date.now() / 1000);
  return FEEDS.map((feed) => {
    const entry = body[feed.coingeckoId];
    if (!entry || typeof entry.usd !== "number") {
      throw new Error(`CoinGecko response lacks ${feed.coingeckoId}`);
    }
    return {
      symbol: feed.symbol,
      account: null,
      feedId: feed.feedId,
      price: entry.usd,
      conf: null,
      exponent: null,
      publishTime: now,
      publishTimeIso: new Date(now * 1000).toISOString(),
      prevPublishTime: null,
      emaPrice: null,
      emaConf: null,
      postedSlot: null,
      ageSecs: 0,
      source: "coingecko-fallback",
    };
  });
}

module.exports = {
  RPC_URL,
  PYTH_PROGRAM_ID,
  FEEDS,
  findPriceUpdatePda,
  parsePriceUpdateV2,
  fetchPythPrices,
  fetchCoinGeckoPrices,
};
