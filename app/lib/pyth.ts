// Harga Pyth ON-CHAIN (devnet) — tanpa Hermes REST (401 sejak Hermes wajib API key).
//
// Price feed account = PDA dari push oracle program, seeds:
//   [shardId sebagai u16 little-endian (2 byte), feedId 32 byte]
// Program push oracle: pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT.
// Akun berisi PriceUpdateV2 (134 byte, owner = receiver program
// rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ):
//   offset 41..73 feedId, 73 price i64 LE, 81 conf u64 LE, 89 exponent i32 LE,
//   93 publish_time i64 LE.
// Terverifikasi langsung dari RPC devnet 6 Des 2026 ~15:03 UTC — ketiga akun
// ada, feedId cocok, publish_time segar (≤2 menit):
//   SOL 7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE ($60,995)
//   BTC 4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo ($45.868,36)
//   ETH 42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC ($1.423,10)
// Derivasi PDA diverifikasi cocok dengan alamat SOL di atas.
//
// Catatan: @pythnetwork/pyth-solana-receiver TIDAK dipakai — entry ESM-nya
// rusak di Node 24 (jito-ts tanpa ekstensi .js) dan derivasi di atas hanya
// butuh web3.js. Bila Pyth berhenti mensponsori update shard 0, harga
// kembali null dan UI memakai fallback CoinGecko (sumber ditampilkan).

import { Connection, PublicKey } from "@solana/web3.js";

export const PYTH_PUSH_ORACLE_PROGRAM_ID = new PublicKey(
  "pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT",
);
export const PYTH_RECEIVER_PROGRAM_ID = new PublicKey(
  "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ",
);

/** Alamat price feed account shard 0 untuk satu feed ID (hex tanpa 0x). */
export function pythPriceFeedAccount(feedIdHex: string, shardId = 0): PublicKey {
  const shard = Buffer.alloc(2);
  shard.writeUInt16LE(shardId, 0);
  const [pda] = PublicKey.findProgramAddressSync(
    [shard, Buffer.from(feedIdHex, "hex")],
    PYTH_PUSH_ORACLE_PROGRAM_ID,
  );
  return pda;
}

export interface PythPrice {
  price: number;
  conf: number;
  exponent: number;
  publishTime: number;
  publishTimeIso: string;
  source: "pyth";
}

/** Baca harga Pyth on-chain. Null bila akun tidak ada / feedId tidak cocok. */
export async function fetchPythPrice(
  conn: Connection,
  feedIdHex: string,
): Promise<PythPrice | null> {
  const account = pythPriceFeedAccount(feedIdHex);
  const info = await conn.getAccountInfo(account);
  if (!info || info.data.length < 125) return null;
  if (!info.owner.equals(PYTH_RECEIVER_PROGRAM_ID)) return null;
  const data = info.data;
  const feed = Buffer.from(data.subarray(41, 73)).toString("hex");
  if (feed !== feedIdHex.toLowerCase()) return null;
  const priceRaw = data.readBigInt64LE(73);
  const confRaw = data.readBigUInt64LE(81);
  const exponent = data.readInt32LE(89);
  const publishTime = Number(data.readBigInt64LE(93));
  return {
    price: Number(priceRaw) * Math.pow(10, exponent),
    conf: Number(confRaw) * Math.pow(10, exponent),
    exponent,
    publishTime,
    publishTimeIso: new Date(publishTime * 1000).toISOString(),
    source: "pyth",
  };
}

const COINGECKO_IDS: Record<string, string> = {
  BTC: "bitcoin",
  ETH: "ethereum",
  SOL: "solana",
};

/** Fallback keyless bila Pyth on-chain gagal (sesuai SPEC). */
export async function fetchCoingeckoPrice(
  symbol: string,
): Promise<{ price: number; source: "coingecko" } | null> {
  const id = COINGECKO_IDS[symbol.toUpperCase()];
  if (!id) return null;
  const res = await fetch(
    `https://api.coingecko.com/api/v3/simple/price?ids=${id}&vs_currencies=usd`,
    { cache: "no-store" },
  );
  if (!res.ok) return null;
  const json = await res.json();
  const price = json?.[id]?.usd;
  if (typeof price !== "number") return null;
  return { price, source: "coingecko" };
}
