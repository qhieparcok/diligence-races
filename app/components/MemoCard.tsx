"use client";

import type { RaceLeg } from "../lib/types";

// Fakta quantum yang BOLEH dipakai — hanya 4 fakta terverifikasi dari SPEC.md.
// Jangan tambah klaim lain. Dipakai bila memo keeper belum menulis bagian
// quantum; bila memo sudah berisi bagian quantum, yang ditampilkan adalah isi
// memo (keeper wajib memakai fakta yang sama).
const QUANTUM_FACTS: Record<string, { facts: string[]; readiness: string }> = {
  BTC: {
    facts: [
      "Per 6 Des 2026 tidak ada serangan kuantum yang terbukti terhadap chain mana pun; NSA (2 Des 2026): 'do not present an immediate and widespread threat'.",
      "Bitcoin: belum ada post-quantum signatures; proposal BIP-360/361, dev jadikan prioritas utama, proposal due akhir Jan 2027.",
    ],
    readiness: "roadmap in progress",
  },
  SOL: {
    facts: [
      "Per 6 Des 2026 tidak ada serangan kuantum yang terbukti terhadap chain mana pun; NSA (2 Des 2026): 'do not present an immediate and widespread threat'.",
      "Solana: core devs menargetkan 31 Mar 2027 untuk post-quantum security di mainnet.",
    ],
    readiness: "dated target 31 Mar 2027",
  },
  ETH: {
    facts: [
      "Per 6 Des 2026 tidak ada serangan kuantum yang terbukti terhadap chain mana pun; NSA (2 Des 2026): 'do not present an immediate and widespread threat'.",
      "Ethereum: quantum safety jadi prioritas utama Ethereum Foundation.",
    ],
    readiness: "top priority",
  },
};

export default function MemoCard({ leg }: { leg: RaceLeg }) {
  const memo = leg.memo;
  const quantum = memo?.quantum ?? QUANTUM_FACTS[leg.symbol];
  return (
    <article className="card memo">
      <h3>
        Memo diligence — {leg.name}
        {memo && (
          <span className="memo-score">
            {" "}
            {memo.totalScore}/100 · {memo.verdict}
          </span>
        )}
      </h3>
      {!memo && (
        <p className="muted">Memo belum tersedia untuk outcome ini.</p>
      )}
      {memo?.sections.map((s) => (
        <section key={s.title}>
          <h4>
            {s.title} — {s.score}/20
          </h4>
          <ul>
            {s.figures.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          {s.flags.length > 0 && (
            <p className="muted">Flag: {s.flags.join("; ")}</p>
          )}
        </section>
      ))}
      {quantum && (
        <section>
          <h4>Quantum-risk — readiness: {quantum.readiness}</h4>
          <ul>
            {quantum.facts.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </section>
      )}
      {memo?.sources && memo.sources.length > 0 && (
        <p className="muted">Sumber: {memo.sources.join(", ")}</p>
      )}
      <p className="muted">Memo screening, bukan saran investasi.</p>
    </article>
  );
}
