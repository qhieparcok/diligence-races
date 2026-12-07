"use client";

import { useCallback, useEffect, useState } from "react";
import { getPhantom, type PhantomProvider } from "../lib/phantom";
import { fetchUsdcBalance, getConnection } from "../lib/solana";
import { PublicKey } from "@solana/web3.js";

export interface ConnectedWallet {
  phantom: PhantomProvider;
  address: string;
}

export default function PhantomConnect({
  onChange,
}: {
  onChange: (w: ConnectedWallet | null) => void;
}) {
  const [address, setAddress] = useState<string | null>(null);
  const [usdc, setUsdc] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const connect = useCallback(async () => {
    setError(null);
    const phantom = getPhantom();
    if (!phantom) {
      setError("Phantom tidak ditemukan. Pasang ekstensi Phantom lalu muat ulang.");
      return;
    }
    try {
      const { publicKey } = await phantom.connect();
      const addr = publicKey.toBase58();
      setAddress(addr);
      onChange({ phantom, address: addr });
      const bal = await fetchUsdcBalance(
        getConnection(),
        new PublicKey(addr),
      );
      setUsdc(bal);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal terhubung ke Phantom.");
    }
  }, [onChange]);

  const disconnect = useCallback(async () => {
    const phantom = getPhantom();
    try {
      await phantom?.disconnect();
    } catch {
      // abaikan — state lokal tetap dibersihkan
    }
    setAddress(null);
    setUsdc(null);
    onChange(null);
  }, [onChange]);

  useEffect(() => {
    const phantom = getPhantom();
    if (!phantom) return;
    // Pulihkan sesi tepercaya tanpa popup (silent reconnect).
    phantom
      .connect({ onlyIfTrusted: true })
      .then(({ publicKey }) => {
        const addr = publicKey.toBase58();
        setAddress(addr);
        onChange({ phantom, address: addr });
        fetchUsdcBalance(getConnection(), new PublicKey(addr)).then(setUsdc);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!address) {
    return (
      <div className="wallet-box">
        <button className="btn-primary" onClick={connect}>
          Hubungkan Phantom (Devnet)
        </button>
        <p className="muted">
          Devnet saja. Pastikan jaringan Phantom kamu di Devnet sebelum trade.
          mUSDC gratis tersedia dari faucet pm-AMM.
        </p>
        {error && <p className="error">{error}</p>}
      </div>
    );
  }

  return (
    <div className="wallet-box">
      <p>
        Terhubung:{" "}
        <code>
          {address.slice(0, 4)}…{address.slice(-4)}
        </code>
        {usdc !== null && (
          <>
            {" · "}
            <strong>{usdc.toLocaleString("id-ID")} mUSDC</strong>
          </>
        )}
      </p>
      <button className="btn-ghost" onClick={disconnect}>
        Putuskan
      </button>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
