"use client";

import { useCallback, useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import PhantomConnect, {
  type ConnectedWallet,
} from "../components/PhantomConnect";
import RaceCard from "../components/RaceCard";
import {
  fetchRaces,
  getConnection,
  marketState,
  readOnlyClient,
} from "../lib/solana";
import { RESOLVE_RULE, type Race } from "../lib/types";

export default function HomePage() {
  const [races, setRaces] = useState<Race[] | null>(null);
  const [prices, setPrices] = useState<
    Record<string, Record<number, number | null>>
  >({});
  const [error, setError] = useState<string | null>(null);
  const [, setWallet] = useState<ConnectedWallet | null>(null);

  const load = useCallback(async () => {
    try {
      const file = await fetchRaces();
      setRaces(file.races);
      if (file.races.length === 0) return;
      const conn = getConnection();
      const client = readOnlyClient(conn);
      const all: Record<string, Record<number, number | null>> = {};
      await Promise.all(
        file.races.map(async (race) => {
          const per: Record<number, number | null> = {};
          await Promise.all(
            race.legMarkets.map(async (pda, i) => {
              try {
                const m = await client.fetchMarket(new PublicKey(pda));
                per[i] = m ? marketState(m).price : null;
              } catch {
                per[i] = null;
              }
            }),
          );
          all[race.id] = per;
        }),
      );
      setPrices(all);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat daftar race.");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <>
      <h1>Diligence Races</h1>
      <p>
        Multi-outcome prediction market di pm-AMM (Solana devnet) — satu race,
        banyak outcome, tiap outcome ditemani memo diligence AI.
      </p>
      <div className="rule-box">
        <strong>Aturan resolve:</strong> {RESOLVE_RULE}
      </div>
      <PhantomConnect onChange={setWallet} />
      {error && <p className="error">{error}</p>}
      {races === null && !error && <p>Memuat daftar race…</p>}
      {races !== null && races.length === 0 && (
        <p>
          Belum ada race. Race pertama (“Aset mana yang pulih duluan dari
          quantum crash?”) dibuat keeper begitu mUSDC tersedia.
        </p>
      )}
      {races?.map((race) => (
        <RaceCard
          key={race.id}
          race={race}
          yesPrices={prices[race.id] ?? {}}
        />
      ))}
      <p className="muted">
        Butuh mUSDC? Klaim gratis 1.000 mUSDC dari faucet pm-AMM di{" "}
        <a
          href="https://pm-amm-devnet.vercel.app"
          target="_blank"
          rel="noreferrer"
        >
          pm-amm-devnet.vercel.app
        </a>{" "}
        (1 klaim/wallet/jam).
      </p>
    </>
  );
}
