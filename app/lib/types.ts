// Tipe data/races.json — kontrak dari SPEC.md (satu-satunya sumber metadata race).

export interface MemoSection {
  title: string;
  score: number;
  figures: string[];
  flags: string[];
}

export interface MemoQuantum {
  facts: string[];
  readiness: string;
}

export interface Memo {
  totalScore: number;
  verdict: string;
  sections: MemoSection[];
  sources: string[];
  quantum?: MemoQuantum;
}

export interface RaceLeg {
  index: number;
  name: string;
  symbol: string;
  pythFeedId: string;
  startPrice: number;
  memo?: Memo;
}

export interface Race {
  id: string;
  name: string;
  theme: string;
  groupId: number;
  groupPda: string;
  legMarketIds: number[];
  legMarkets: string[];
  legs: RaceLeg[];
  startTs: number;
  endTs: number;
  durationSecs: number;
  status: "live" | "ended" | "resolved";
  winningLeg: number | null;
  winningReason: string | null;
  rule: string;
  creator: string;
  createTx: string;
}

export interface RacesFile {
  version: number;
  updatedAt: string;
  races: Race[];
}

/** Aturan resolve — teks PERSIS dari SPEC.md, jangan diubah. */
export const RESOLVE_RULE =
  "Pemenang = % kenaikan harga tertinggi dari harga awal race ke harga saat race berakhir, dibaca dari oracle Pyth. Harga awal dicatat saat race dibuat. Seri (selisih < 0,01%) → leg dengan indeks terendah menang.";
