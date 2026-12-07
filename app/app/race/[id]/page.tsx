"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { PublicKey } from "@solana/web3.js";
import PhantomConnect, {
  type ConnectedWallet,
} from "../../../components/PhantomConnect";
import MemoCard from "../../../components/MemoCard";
import TradePanel from "../../../components/TradePanel";
import ClaimPanel from "../../../components/ClaimPanel";
import {
  fetchRaces,
  getConnection,
  marketState,
  providerClient,
  readOnlyClient,
  type MarketAccount,
} from "../../../lib/solana";
import { fetchCoingeckoPrice, fetchPythPrice } from "../../../lib/pyth";
import { PhantomWallet } from "../../../lib/phantom";
import { RESOLVE_RULE, type Race } from "../../../lib/types";

interface LegLive {
  yesPrice: number | null;
  pythPrice: number | null;
  pythSource: "pyth" | "coingecko" | null;
  pythAgeSec: number | null;
}

function pctChange(now: number | null, start: number): number | null {
  if (now === null || start === 0) return null;
  return ((now - start) / start) * 100;
}

export default function RacePage() {
  const params = useParams();
  const id = typeof params.id === "string" ? params.id : "";
  const [race, setRace] = useState<Race | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState<Record<number, LegLive>>({});
  const [markets, setMarkets] = useState<
    Record<number, NonNullable<MarketAccount> | null>
  >({});
  const [wallet, setWallet] = useState<ConnectedWallet | null>(null);

  const pClient = useMemo(() => {
    if (!wallet) return null;
    try {
      return providerClient(
        getConnection(),
        new PhantomWallet(wallet.phantom),
      );
    } catch {
      return null;
    }
  }, [wallet]);

  const load = useCallback(async () => {
    setError(null);
    try {
      const file = await fetchRaces();
      const found = file.races.find((r) => r.id === id);
      if (!found) {
        setNotFound(true);
        return;
      }
      setRace(found);
      const conn = getConnection();
      const client = readOnlyClient(conn);
      const m: Record<number, NonNullable<MarketAccount> | null> = {};
      await Promise.all(
        found.legMarkets.map(async (pda, i) => {
          try {
            m[i] = await client.fetchMarket(new PublicKey(pda));
          } catch {
            m[i] = null;
          }
        }),
      );
      setMarkets(m);
      const l: Record<number, LegLive> = {};
      await Promise.all(
        found.legs.map(async (leg) => {
          const yesPrice = m[leg.index] ? marketState(m[leg.index]!).price : null;
          let pythPrice: number | null = null;
          let pythSource: LegLive["pythSource"] = null;
          let pythAgeSec: number | null = null;
          try {
            const p = await fetchPythPrice(conn, leg.pythFeedId);
            if (p) {
              pythPrice = p.price;
              pythSource = "pyth";
              pythAgeSec = Math.floor(Date.now() / 1000) - p.publishTime;
            }
          } catch {
            // lanjut ke fallback
          }
          if (pythPrice === null) {
            try {
              const c = await fetchCoingeckoPrice(leg.symbol);
              if (c) {
                pythPrice = c.price;
                pythSource = "coingecko";
              }
            } catch {
              // harga tetap null — UI menampilkan "belum tersedia"
            }
          }
          l[leg.index] = { yesPrice, pythPrice, pythSource, pythAgeSec };
        }),
      );
      setLive(l);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat race.");
    }
  }, [id]);

  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);

  if (notFound) {
    return (
      <>
        <p>Race tidak ditemukan.</p>
        <Link href="/">← Kembali ke daftar race</Link>
      </>
    );
  }
  if (error) return <p className="error">{error}</p>;
  if (!race) return <p>Memuat race…</p>;

  const endDate = new Date(race.endTs * 1000);
  const winner =
    race.winningLeg !== null ? race.legs[race.winningLeg] : null;
  const nowSec = Math.floor(Date.now() / 1000);
  const secondsLeft = race.endTs - nowSec;

  return (
    <>
      <Link href="/">← Semua race</Link>
      <h1>{race.name}</h1>
      <p className="muted">
        Status: <strong>{race.status}</strong> · Berakhir:{" "}
        {endDate.toLocaleString("id-ID")}
        {race.status === "live" && secondsLeft > 0 && (
          <> · Sisa {Math.floor(secondsLeft / 60)} menit</>
        )}
        {" · "}Durasi {Math.round(race.durationSecs / 60)} menit
      </p>
      {winner && (
        <p>
          Pemenang: <strong>{winner.name}</strong>
          {race.winningReason ? ` — ${race.winningReason}` : ""}
        </p>
      )}
      <div className="rule-box">
        <strong>Aturan resolve:</strong> {RESOLVE_RULE}
      </div>
      <PhantomConnect onChange={setWallet} />

      <h2>Outcome</h2>
      <div className="grid-2">
        {race.legs.map((leg) => {
          const lv = live[leg.index];
          const change = pctChange(lv?.pythPrice ?? null, leg.startPrice);
          return (
            <article className="card" key={leg.index}>
              <h3>
                {leg.name} (leg {leg.index})
              </h3>
              <p>
                Harga YES:{" "}
                {lv?.yesPrice === undefined
                  ? "…"
                  : lv?.yesPrice === null
                    ? "belum tersedia"
                    : `${(lv.yesPrice * 100).toFixed(1)}%`}
              </p>
              <p>
                Harga Pyth saat ini:{" "}
                {lv?.pythPrice === undefined || lv?.pythPrice === null
                  ? "belum tersedia"
                  : `$${lv.pythPrice.toLocaleString("id-ID", { maximumFractionDigits: 2 })}`}
                {lv?.pythSource === "pyth" && (
                  <span className="muted">
                    {" "}
                    (on-chain{lv.pythAgeSec !== null ? `, ${lv.pythAgeSec} dtk lalu` : ""})
                  </span>
                )}
                {lv?.pythSource === "coingecko" && (
                  <span className="muted"> (fallback CoinGecko)</span>
                )}
              </p>
              <p>
                Harga awal race: $
                {leg.startPrice.toLocaleString("id-ID", {
                  maximumFractionDigits: 2,
                })}
                {change !== null && (
                  <>
                    {" → "}
                    <strong>
                      {change >= 0 ? "+" : ""}
                      {change.toFixed(2)}%
                    </strong>
                  </>
                )}
              </p>
              {race.status === "live" && (
                <TradePanel
                  legName={leg.name}
                  marketPda={race.legMarkets[leg.index]}
                  market={markets[leg.index] ?? null}
                  wallet={wallet}
                  client={pClient}
                />
              )}
            </article>
          );
        })}
      </div>

      <ClaimPanel
        legNames={race.legs.map((l) => l.name)}
        legMarketPdas={race.legMarkets}
        wallet={wallet}
        client={pClient}
        raceResolved={race.status === "resolved"}
      />

      <h2>Memo diligence</h2>
      {race.legs.map((leg) => (
        <MemoCard key={leg.index} leg={leg} />
      ))}

      <p className="muted">
        Group PDA: <code>{race.groupPda}</code> · Creator:{" "}
        <code>{race.creator}</code>
      </p>
    </>
  );
}
