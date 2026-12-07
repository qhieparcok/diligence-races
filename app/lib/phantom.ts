// Phantom (injected window.solana) — DEVNET saja.
// User WAJIB mengganti jaringan Phantom ke Devnet sebelum trade; app
// menampilkan peringatan bila belum terhubung. Tidak ada keypair/server-side.

import {
  Keypair,
  PublicKey,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";
import type { Wallet } from "@anchor-lang/core";

export interface PhantomProvider {
  isPhantom?: boolean;
  publicKey?: { toBase58(): string };
  connect: (opts?: { onlyIfTrusted?: boolean }) => Promise<{
    publicKey: { toBase58(): string };
  }>;
  disconnect: () => Promise<void>;
  signTransaction: <T extends Transaction | VersionedTransaction>(
    tx: T,
  ) => Promise<T>;
  signAllTransactions: <T extends Transaction | VersionedTransaction>(
    txs: T[],
  ) => Promise<T[]>;
  on?: (event: string, cb: (...args: unknown[]) => void) => void;
  off?: (event: string, cb: (...args: unknown[]) => void) => void;
}

export function getPhantom(): PhantomProvider | null {
  if (typeof window === "undefined") return null;
  const solana = (window as unknown as { solana?: PhantomProvider }).solana;
  if (!solana || !solana.isPhantom) return null;
  return solana;
}

/** Adapter minimal agar AnchorProvider bisa memakai Phantom sebagai wallet. */
export class PhantomWallet implements Wallet {
  constructor(private phantom: PhantomProvider) {}

  // Anchor's Wallet interface mensyaratkan `payer: Keypair`, tapi wallet
  // browser tidak pernah mengekspos keypair. AnchorProvider di jalur browser
  // hanya memakai publicKey + signTransaction/signAllTransactions — `payer`
  // tidak pernah dibaca saat trade/claim — jadi getter ini hanya memenuhi
  // tipe dan melempar bila ada kode yang keliru memakainya.
  get payer(): Keypair {
    throw new Error("Phantom tidak mengekspos keypair (payer tidak tersedia)");
  }

  get publicKey(): PublicKey {
    if (!this.phantom.publicKey) {
      throw new Error("Phantom belum terhubung");
    }
    return new PublicKey(this.phantom.publicKey.toBase58());
  }

  async signTransaction<T extends Transaction | VersionedTransaction>(
    tx: T,
  ): Promise<T> {
    return this.phantom.signTransaction(tx);
  }

  async signAllTransactions<T extends Transaction | VersionedTransaction>(
    txs: T[],
  ): Promise<T[]> {
    return this.phantom.signAllTransactions(txs);
  }
}
