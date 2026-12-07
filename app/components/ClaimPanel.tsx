"use client";

import { useCallback, useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import type { PmAmmClient } from "@pm-amm/sdk";
import { fetchLegPosition, getConnection, solscanTxUrl } from "../lib/solana";
import type { ConnectedWallet } from "./PhantomConnect";

interface LegPosition {
  yes: number;
  no: number;
}

export default function ClaimPanel({
  legNames,
  legMarketPdas,
  wallet,
  client,
  raceResolved,
}: {
  legNames: string[];
  legMarketPdas: string[];
  wallet: ConnectedWallet | null;
  /** Client dengan provider Phantom (flows.* butuh provider). */
  client: PmAmmClient | null;
  raceResolved: boolean;
}) {
  const [positions, setPositions] = useState<Record<number, LegPosition>>({});
  const [claimable, setClaimable] = useState<
    { legIndex: number; yesBalance: number; noBalance: number }[]
  >([]);
  const [busy, setBusy] = useState(false);
  const [sig, setSig] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!wallet || !client) return;
    setLoading(true);
    setError(null);
    try {
      const conn = getConnection();
      const owner = new PublicKey(wallet.address);
      const markets = legMarketPdas.map((p) => new PublicKey(p));
      const pos: Record<number, LegPosition> = {};
      await Promise.all(
        markets.map(async (m, i) => {
          pos[i] = await fetchLegPosition(conn, client, m, owner);
        }),
      );
      setPositions(pos);
      const legs = await client.flows.findClaimableLegs(markets, owner);
      setClaimable(
        legs.map((l) => ({
          legIndex: l.legIndex,
          yesBalance: l.yesBalance,
          noBalance: l.noBalance,
        })),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal membaca posisi.");
    } finally {
      setLoading(false);
    }
  }, [wallet, client, legMarketPdas]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const claim = async () => {
    setError(null);
    setSig(null);
    if (!wallet || !client) {
      setError("Hubungkan Phantom (Devnet) dulu.");
      return;
    }
    setBusy(true);
    try {
      const markets = legMarketPdas.map((p) => new PublicKey(p));
      const { legsClaimed } = await client.flows.claimAllGroupWinnings({
        legMarkets: markets,
      });
      setSig(`legsClaimed=${legsClaimed}`);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Claim gagal.");
    } finally {
      setBusy(false);
    }
  };

  if (!wallet) {
    return (
      <div className="card">
        <h3>Posisi &amp; claim</h3>
        <p className="muted">Hubungkan Phantom (Devnet) untuk melihat posisi.</p>
      </div>
    );
  }

  return (
    <div className="card">
      <h3>Posisi &amp; claim</h3>
      <button className="btn-ghost" onClick={refresh} disabled={loading}>
        {loading ? "Memuat…" : "Muat ulang posisi"}
      </button>
      <ul className="leg-list">
        {legNames.map((name, i) => (
          <li key={name}>
            <span>
              <strong>{name}</strong>
            </span>
            <span>
              {positions[i] === undefined
                ? "…"
                : `${positions[i].yes.toLocaleString("id-ID")} YES · ${positions[i].no.toLocaleString("id-ID")} NO`}
            </span>
          </li>
        ))}
      </ul>
      {raceResolved && claimable.length > 0 && (
        <>
          <p>
            Leg yang bisa di-claim:{" "}
            {claimable.map((c) => legNames[c.legIndex]).join(", ")}
          </p>
          <button className="btn-primary" onClick={claim} disabled={busy}>
            {busy ? "Memproses…" : "Claim semua kemenangan"}
          </button>
        </>
      )}
      {raceResolved && claimable.length === 0 && (
        <p className="muted">Tidak ada leg yang bisa di-claim untuk wallet ini.</p>
      )}
      {!raceResolved && (
        <p className="muted">Claim dibuka setelah race ter-resolve.</p>
      )}
      {sig && <p>{sig.startsWith("legsClaimed") ? `Claim selesai (${sig}).` : (
        <a href={solscanTxUrl(sig)} target="_blank" rel="noreferrer">
          {sig.slice(0, 8)}…{sig.slice(-8)} (Solscan devnet)
        </a>
      )}</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
