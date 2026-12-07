"use client";

import { useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import {
  quoteBuy,
  solscanTxUrl,
  type BuySide,
  type MarketAccount,
} from "../lib/solana";
import type { PmAmmClient } from "@pm-amm/sdk";
import type { ConnectedWallet } from "./PhantomConnect";

export default function TradePanel({
  legName,
  marketPda,
  market,
  wallet,
  client,
}: {
  legName: string;
  marketPda: string;
  market: NonNullable<MarketAccount> | null;
  wallet: ConnectedWallet | null;
  /** Client dengan provider Phantom; null bila wallet belum terhubung. */
  client: PmAmmClient | null;
}) {
  const [amount, setAmount] = useState("5");
  const [busy, setBusy] = useState<BuySide | null>(null);
  const [sig, setSig] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const amountMicro = useMemo(() => {
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.round(n * 1_000_000);
  }, [amount]);

  const quoteYes = useMemo(
    () => (market && amountMicro > 0 ? quoteBuy(market, amountMicro, "yes") : null),
    [market, amountMicro],
  );
  const quoteNo = useMemo(
    () => (market && amountMicro > 0 ? quoteBuy(market, amountMicro, "no") : null),
    [market, amountMicro],
  );

  const buy = async (side: BuySide) => {
    setError(null);
    setSig(null);
    if (!wallet || !client) {
      setError("Hubungkan Phantom (Devnet) dulu.");
      return;
    }
    if (!market || amountMicro <= 0) {
      setError("Jumlah harus lebih dari 0 mUSDC.");
      return;
    }
    const quote = quoteBuy(market, amountMicro, side);
    setBusy(side);
    try {
      const signature = await client.send.swap(
        new PublicKey(marketPda),
        side === "yes" ? "usdcToYes" : "usdcToNo",
        amountMicro,
        quote.minOut,
      );
      setSig(signature);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Swap gagal.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="card trade">
      <h3>Trade — {legName}</h3>
      <label>
        Jumlah (mUSDC)
        <input
          type="number"
          min="0"
          step="0.1"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </label>
      <p className="muted">
        Fee 2% dipotong dari leg USDC. Quote dihitung dari 98% input + slippage
        1% (minOut).
      </p>
      <p className="muted">
        Perkiraan: {amountMicro > 0 ? `${Number(amount).toLocaleString("id-ID")} mUSDC` : "—"}
        {" → "}
        {quoteYes !== null ? `${quoteYes.output.toLocaleString("id-ID", { maximumFractionDigits: 2 })} YES` : "—"}
        {" / "}
        {quoteNo !== null ? `${quoteNo.output.toLocaleString("id-ID", { maximumFractionDigits: 2 })} NO` : "—"}
      </p>
      <div className="trade-buttons">
        <button
          className="btn-buy-yes"
          disabled={!wallet || busy !== null || amountMicro <= 0}
          onClick={() => buy("yes")}
        >
          {busy === "yes" ? "Memproses…" : `Beli YES ${legName}`}
        </button>
        <button
          className="btn-buy-no"
          disabled={!wallet || busy !== null || amountMicro <= 0}
          onClick={() => buy("no")}
        >
          {busy === "no" ? "Memproses…" : `Beli NO ${legName}`}
        </button>
      </div>
      {!wallet && (
        <p className="muted">Hubungkan Phantom (Devnet) untuk trade.</p>
      )}
      {sig && (
        <p>
          Terkirim:{" "}
          <a href={solscanTxUrl(sig)} target="_blank" rel="noreferrer">
            {sig.slice(0, 8)}…{sig.slice(-8)} (Solscan devnet)
          </a>
        </p>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
