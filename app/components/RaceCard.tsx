"use client";

import Link from "next/link";
import type { Race } from "../lib/types";

function statusLabel(status: Race["status"]): string {
  if (status === "live") return "LIVE";
  if (status === "ended") return "BERAKHIR";
  return "TERRESOLVE";
}

export default function RaceCard({
  race,
  yesPrices,
}: {
  race: Race;
  yesPrices: Record<number, number | null>;
}) {
  const endDate = new Date(race.endTs * 1000);
  const winner =
    race.winningLeg !== null ? race.legs[race.winningLeg] : null;
  return (
    <article className="card">
      <div className="card-head">
        <h2>{race.name}</h2>
        <span className={`badge badge-${race.status}`}>
          {statusLabel(race.status)}
        </span>
      </div>
      <p className="muted">
        Berakhir: {endDate.toLocaleString("id-ID")} · Durasi{" "}
        {Math.round(race.durationSecs / 60)} menit · {race.legs.length} outcome
      </p>
      <ul className="leg-list">
        {race.legs.map((leg) => (
          <li key={leg.index}>
            <span>
              <strong>{leg.name}</strong>
              {leg.memo && (
                <span className="muted">
                  {" "}
                  · memo {leg.memo.totalScore}/100 ({leg.memo.verdict})
                </span>
              )}
            </span>
            <span>
              {yesPrices[leg.index] === undefined
                ? "…"
                : yesPrices[leg.index] === null
                  ? "harga belum tersedia"
                  : `YES ${(yesPrices[leg.index]! * 100).toFixed(1)}%`}
            </span>
          </li>
        ))}
      </ul>
      {winner && (
        <p>
          Pemenang: <strong>{winner.name}</strong>
          {race.winningReason ? ` — ${race.winningReason}` : ""}
        </p>
      )}
      <Link className="btn-primary" href={`/race/${race.id}`}>
        Buka race
      </Link>
    </article>
  );
}
