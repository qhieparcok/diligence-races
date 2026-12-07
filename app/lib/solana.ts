// Akses pm-AMM devnet + data/races.json. Read-only kecuali trade/claim,
// yang memakai provider dari wallet Phantom user (bukan keypair server).
//
// Konstanta dari SPEC.md (terverifikasi):
//   Program ID pm-AMM: GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y
//   mUSDC mint (devnet, 6 dp): 3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ
//   RPC default: https://api.devnet.solana.com
// DEVNET SAJA. Jangan ganti ke mainnet.

import { AnchorProvider } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import {
  estimateSwapOutput,
  i80f48ToNumber,
  priceFromReserves,
} from "@pm-amm/sdk/math";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Connection, PublicKey } from "@solana/web3.js";
import type { RacesFile } from "./types";
import type { PhantomWallet } from "./phantom";

export const PROGRAM_ID = new PublicKey(
  "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y",
);
export const USDC_MINT = new PublicKey(
  "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ",
);
export const USDC_DECIMALS = 6;

export const RPC_URL =
  process.env.NEXT_PUBLIC_SOLANA_RPC || "https://api.devnet.solana.com";
export const RACES_JSON_URL =
  process.env.NEXT_PUBLIC_RACES_JSON_URL ||
  "https://raw.githubusercontent.com/qhieparcok/diligence-races/main/data/races.json";

export function getConnection(): Connection {
  return new Connection(RPC_URL, "confirmed");
}

/** Client read-only (tanpa provider): fetch market/group + PDA helpers. */
export function readOnlyClient(conn: Connection): PmAmmClient {
  return PmAmmClient.readOnly(conn, PROGRAM_ID, USDC_MINT);
}

/** Client dengan provider Phantom user — untuk send.swap dan claim. */
export function providerClient(
  conn: Connection,
  wallet: PhantomWallet,
): PmAmmClient {
  const provider = new AnchorProvider(conn, wallet, {
    commitment: "confirmed",
  });
  return PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
}

export type MarketAccount = Awaited<
  ReturnType<PmAmmClient["fetchMarket"]>
>;

/**
 * Harga YES + L_eff saat ini, dengan reserves di-rescale ke L_eff sekarang.
 * (Disalin dari marketState() di pm-amm-quickstart/index.cjs — JANGAN quote
 * reserves mentah: reserves tersimpan di lastAccrualTs dan meng-overpromise
 * 15-80% pada market yang idle.)
 */
export function marketState(m: NonNullable<MarketAccount>): {
  x: number;
  y: number;
  lEff: number;
  price: number;
} {
  const now = Math.floor(Date.now() / 1000);
  const endTs = m.endTs.toNumber();
  const lZero = i80f48ToNumber(m.lZero);
  const lEff = lZero * Math.sqrt(Math.max(endTs - now, 1));
  const lLast =
    lZero * Math.sqrt(Math.max(endTs - m.lastAccrualTs.toNumber(), 1));
  const x = i80f48ToNumber(m.reserveYes) * (lEff / lLast);
  const y = i80f48ToNumber(m.reserveNo) * (lEff / lLast);
  return { x, y, lEff, price: priceFromReserves(x, y, lEff) };
}

/** Fetch data/races.json saat RUNTIME (bukan build-time), tanpa cache. */
export async function fetchRaces(): Promise<RacesFile> {
  const res = await fetch(RACES_JSON_URL, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`races.json ${res.status}`);
  }
  return (await res.json()) as RacesFile;
}

/** Saldo ATA YES/NO satu leg market untuk satu wallet (0 bila akun belum ada). */
export async function fetchLegPosition(
  conn: Connection,
  client: PmAmmClient,
  marketPda: PublicKey,
  owner: PublicKey,
): Promise<{ yes: number; no: number }> {
  const read = async (mint: PublicKey): Promise<number> => {
    const ata = getAssociatedTokenAddressSync(mint, owner);
    try {
      const bal = await conn.getTokenAccountBalance(ata);
      return Number(bal.value.uiAmount ?? 0);
    } catch {
      return 0;
    }
  };
  const [yes, no] = await Promise.all([
    read(client.yesMint(marketPda)),
    read(client.noMint(marketPda)),
  ]);
  return { yes, no };
}

/** Saldo mUSDC wallet user (0 bila akun belum ada). */
export async function fetchUsdcBalance(
  conn: Connection,
  owner: PublicKey,
): Promise<number> {
  const ata = getAssociatedTokenAddressSync(USDC_MINT, owner);
  try {
    const bal = await conn.getTokenAccountBalance(ata);
    return Number(bal.value.uiAmount ?? 0);
  } catch {
    return 0;
  }
}

export type BuySide = "yes" | "no";

/**
 * Quote beli YES/NO dengan mUSDC.
 * Fee 2% dipotong dari leg USDC dan estimateSwapOutput fee-unaware — jadi
 * quote dihitung dari 98% input, lalu minOut = 99% dari output (slippage 1%).
 * amountMicro = unit mentah 6 dp (1 mUSDC = 1.000.000).
 */
export function quoteBuy(
  market: NonNullable<MarketAccount>,
  amountMicro: number,
  side: BuySide,
): { output: number; minOut: number } {
  const { x, y, lEff } = marketState(market);
  const { output } = estimateSwapOutput(x, y, lEff, amountMicro * 0.98, side);
  return { output, minOut: Math.floor(output * 0.99) };
}

export function solscanTxUrl(sig: string): string {
  return `https://solscan.io/tx/${sig}?cluster=devnet`;
}

export function solscanAccountUrl(addr: string): string {
  return `https://solscan.io/account/${addr}?cluster=devnet`;
}
