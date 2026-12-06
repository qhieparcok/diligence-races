// memo.cjs — Diligence Races memo builder (keeper).
//
// Calls the LOCAL CoinGecko Long Tail diligence server (localhost:3000,
// /api/diligence) for every race leg and writes a compact memo into the
// `memo` field of each leg in data/races.json.
//
// Data rules (TELITI — no fabricated figures):
// - Sections 1 (price-history) and 5 (comparables) come from the ticker
//   memo (classic CoinGecko data for the real coin: BTC / SOL / ETH).
// - Sections 2 (liquidity), 3 (holders) and 4 (security) come from the
//   Solana wrapped-mint memo, because the ticker memo serves those three
//   sections from labelled MOCK placeholders (BONK values) when the coin
//   has no Solana mint. Mock figures are NEVER stored.
// - BTC has no CoinGecko-mapped Solana mint (both known wraps — Wormhole
//   3NZ9JMVBmGAqocybic2c7gSLiCSF7AOrK1vM2P6qP7 and Sollet
//   9n4nbM75f5Ui33ZbPYXn59EwSgE8CGsHtAeTH5YfeJ9 — resolve to no classic
//   coin id, and GeckoTerminal returns 404 for both). Its onchain sections
//   are therefore stored as unscored `unavailable` sections with NO
//   figures, and totalScore/maxScore count only the scored sections.
// - The CoinGecko API key is NEVER handled here: only the local server
//   reads it from its own .env (mode 600). This script only does plain
//   HTTP GETs against localhost.
//
// Usage:
//   node keeper/memo.cjs [--race <id>] [--leg BTC|SOL|ETH] [--force]
//   node keeper/memo.cjs --dry-run [--leg SOL]   # print memos, write nothing
// Env: COINGECKO_LOCAL (default http://localhost:3000),
//      RACES_JSON (default <repo>/data/races.json)

"use strict";

const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");
const RACES_PATH = process.env.RACES_JSON || path.join(REPO_ROOT, "data", "races.json");
const CG_BASE = (process.env.COINGECKO_LOCAL || "http://localhost:3000").replace(/\/$/, "");

// Solana wrapped mints that CoinGecko maps to a classic coin id, so the
// local /api/diligence endpoint returns LIVE onchain sections for them.
// Verified 6 Dec 2026 via the local endpoint (mockSections: []).
// BTC: no usable wrap (see header) -> mint: null.
const LEGS = [
  { symbol: "BTC", ticker: "BTC", mint: null },
  { symbol: "SOL", ticker: "SOL", mint: "So11111111111111111111111111111111111111112" },
  { symbol: "ETH", ticker: "ETH", mint: "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs" },
];

// Section 6 "quantum-risk" — ONLY these four verified facts (SPEC).
// Do not add numbers or claims beyond them.
const QUANTUM_FACTS = [
  "Per 6 Des 2026 tidak ada serangan kuantum yang terbukti terhadap chain mana pun; NSA (2 Des 2026): 'do not present an immediate and widespread threat'.",
  "Bitcoin: belum ada post-quantum signatures; proposal BIP-360/361, dev jadikan prioritas utama, proposal due akhir Jan 2027.",
  "Solana: core devs menargetkan 31 Mar 2027 untuk post-quantum security di mainnet.",
  "Ethereum: quantum safety jadi prioritas utama Ethereum Foundation.",
];
const QUANTUM_READINESS = {
  BTC: "roadmap in progress",
  SOL: "dated target 31 Mar 2027",
  ETH: "top priority",
};

const DISCLAIMER = "Memo screening, bukan saran investasi.";

// Figures kept per section (SPEC: 2-3 most important figures).
const KEEP_FIGURES = {
  "price-history": ["Price (USD)", "24h change", "Market cap"],
  liquidity: ["Top pool", "Total reserve (top pools)", "Top-pool 24h volume"],
  holders: ["Holder count", "Top 10 holders share", "Top holder"],
  security: ["Mint authority disabled", "Freeze authority disabled", "GT score"],
  comparables: ["Token FDV", "Comparable median FDV"],
};

async function fetchJson(url, timeoutMs = 90000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    const body = await res.json();
    if (!res.ok) {
      throw new Error(`GET ${url} -> HTTP ${res.status}: ${body.error || JSON.stringify(body).slice(0, 200)}`);
    }
    return body;
  } finally {
    clearTimeout(t);
  }
}

function pickFigures(section, wantedLabels) {
  if (!section) return [];
  const out = [];
  for (const label of wantedLabels) {
    const fig = (section.figures || []).find((f) => f.label === label);
    if (fig && !fig.mock) {
      out.push({
        label: fig.label,
        value: fig.value,
        sourceLabel: fig.sourceLabel,
        sourceUrl: fig.sourceUrl,
      });
    }
  }
  return out;
}

function trimSection(full, id) {
  const src = (full.sections || []).find((s) => s.id === id);
  if (!src) return null;
  return {
    id: src.id,
    title: src.title,
    score: src.score,
    maxScore: src.maxScore,
    figures: pickFigures(src, KEEP_FIGURES[id] || []),
    flags: src.flags || [],
    note: src.note || "",
    ...(src.mock ? { mock: true } : {}),
  };
}

function unavailableSection(id, title, note) {
  return {
    id,
    title,
    score: null,
    maxScore: 20,
    figures: [],
    flags: [],
    note,
    unavailable: true,
  };
}

async function buildLegMemo(leg) {
  const tickerMemo = await fetchJson(
    `${CG_BASE}/api/diligence?input=${encodeURIComponent(leg.ticker)}`,
  );
  if (tickerMemo.error) {
    throw new Error(`diligence for ${leg.ticker} failed: ${tickerMemo.error}`);
  }

  let mintMemo = null;
  let mintError = null;
  if (leg.mint) {
    try {
      mintMemo = await fetchJson(
        `${CG_BASE}/api/diligence?input=${encodeURIComponent(leg.mint)}`,
      );
      if (mintMemo.error) throw new Error(mintMemo.error);
    } catch (e) {
      mintError = e.message;
    }
  }

  const sections = [];
  // 1 + 5: live classic data from the ticker memo.
  for (const id of ["price-history", "comparables"]) {
    const s = trimSection(tickerMemo, id);
    if (!s) throw new Error(`ticker memo for ${leg.ticker} lacks section ${id}`);
    sections.push(s);
  }
  // 2-4: live onchain data from the wrapped-mint memo (never mock).
  const onchainIds = [
    ["liquidity", "2. Liquidity"],
    ["holders", "3. Holder concentration"],
    ["security", "4. Security flags"],
  ];
  for (const [id, title] of onchainIds) {
    let s = null;
    if (mintMemo && !(mintMemo.mockSections || []).includes(id)) {
      s = trimSection(mintMemo, id);
    }
    if (s && s.figures.length > 0) {
      sections.push(s);
    } else {
      sections.push(
        unavailableSection(
          id,
          title,
          leg.mint
            ? `Onchain data unavailable for ${leg.symbol} (${mintError || "mint memo returned no live figures for this section"}); section not scored, no figures stored.`
            : `No CoinGecko-mapped Solana mint for ${leg.symbol}; onchain liquidity/holder/security data unavailable — section not scored, no figures stored (mock placeholders deliberately omitted).`,
        ),
      );
    }
  }
  // Keep canonical section order 1..5.
  const order = ["price-history", "liquidity", "holders", "security", "comparables"];
  sections.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));

  const scored = sections.filter((s) => typeof s.score === "number");
  const totalScore = scored.reduce((sum, s) => sum + s.score, 0);
  const maxScore = scored.reduce((sum, s) => sum + s.maxScore, 0);
  const pct = maxScore > 0 ? totalScore / maxScore : 0;
  // TELITI (6 Des): the verdict must never claim "no red flag" while a
  // section carries one. SOL scored 80/100 yet its holders section is 0/20
  // with "RED FLAG: top 10 holders control 59.8% of supply" — the old
  // pct-only verdict ("Strong — no red flag triggered") contradicted it.
  const redFlags = sections.flatMap((s) => (s.flags || []).filter((f) => /red flag/i.test(f)));
  const redFlagText = redFlags.map((f) => f.replace(/^RED FLAG:\s*/i, ""));
  const verdict =
    pct >= 0.8
      ? redFlags.length > 0
        ? `Strong score — red flag: ${redFlagText[0]}${redFlags.length > 1 ? ` (+${redFlags.length - 1} more)` : ""}`
        : "Strong — no red flag triggered"
      : pct >= 0.5
        ? "Mixed — review the flagged sections"
        : "Weak — multiple red flags";
  const unscored = sections.filter((s) => typeof s.score !== "number").map((s) => s.id);

  const sources = [
    ...new Set(
      sections
        .flatMap((s) => s.figures.map((f) => f.sourceUrl))
        .filter(Boolean),
    ),
  ];

  return {
    symbol: leg.symbol,
    generatedAt: tickerMemo.generatedAt,
    totalScore,
    maxScore,
    verdict:
      unscored.length > 0
        ? `${verdict} (${scored.length} of 5 sections scored; unscored: ${unscored.join(", ")})`
        : verdict,
    sections,
    quantum: {
      title: "6. Quantum risk",
      readiness: QUANTUM_READINESS[leg.symbol],
      facts: QUANTUM_FACTS,
    },
    sources,
    onchainMint: leg.mint,
    disclaimer: DISCLAIMER,
  };
}

function parseArgs(argv) {
  const args = { race: null, leg: null, force: false, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--race") args.race = argv[++i];
    else if (argv[i] === "--leg") args.leg = argv[++i];
    else if (argv[i] === "--force") args.force = true;
    else if (argv[i] === "--dry-run") args.dryRun = true;
    else throw new Error(`unknown arg: ${argv[i]}`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  // Read the races file BEFORE any API call when we intend to write, so a
  // missing race fails fast instead of burning API calls first.
  let data = null;
  let races = null;
  if (!args.dryRun) {
    data = JSON.parse(fs.readFileSync(RACES_PATH, "utf8"));
    if (!Array.isArray(data.races) || data.races.length === 0) {
      console.error(
        `ERROR: ${RACES_PATH} has no races yet (create-race.cjs has not created one). ` +
          `Nothing written. Re-run with --dry-run to preview memos, or run again after the race exists.`,
      );
      process.exit(2);
    }
    races = args.race ? data.races.filter((r) => r.id === args.race) : data.races;
    if (races.length === 0) throw new Error(`no race with id ${args.race} in ${RACES_PATH}`);
  }

  // Fail fast with a clear message if the local server is down — never
  // invent figures from memory.
  try {
    await fetchJson(`${CG_BASE}/api/diligence?input=BTC`, 15000);
  } catch (e) {
    console.error(
      `ERROR: local CoinGecko diligence server not reachable at ${CG_BASE} (${e.message}).\n` +
        `Start it first: cd ~/workspace/coingecko-longtail-diligence && npm run build && node dist/server.js\n` +
        `Aborting — no memo written, no figures fabricated.`,
    );
    process.exit(1);
  }

  const wantedLegs = args.leg
    ? LEGS.filter((l) => l.symbol === args.leg.toUpperCase())
    : LEGS;
  if (wantedLegs.length === 0) throw new Error(`unknown leg: ${args.leg}`);

  const memos = {};
  for (const leg of wantedLegs) {
    console.error(`Fetching live memo for ${leg.symbol}...`);
    memos[leg.symbol] = await buildLegMemo(leg);
    console.error(
      `  ${leg.symbol}: score ${memos[leg.symbol].totalScore}/${memos[leg.symbol].maxScore} — ${memos[leg.symbol].verdict}`,
    );
  }

  if (args.dryRun) {
    console.log(JSON.stringify(memos, null, 2));
    return;
  }

  let wrote = 0;
  for (const race of races) {
    for (const leg of race.legs || []) {
      const memo = memos[leg.symbol];
      if (!memo) continue;
      if (leg.memo && !args.force) {
        console.log(`Skipping ${race.id} leg ${leg.symbol}: memo already present (use --force to rebuild).`);
        continue;
      }
      leg.memo = memo;
      wrote++;
      console.log(`Wrote memo for ${race.id} leg ${leg.symbol}.`);
    }
  }

  if (wrote > 0) {
    data.updatedAt = new Date().toISOString();
    const tmp = `${RACES_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n");
    fs.renameSync(tmp, RACES_PATH);
    console.log(`Updated ${RACES_PATH} (${wrote} memo(s)).`);
  } else {
    console.log("No memos written.");
  }
}

main().catch((e) => {
  console.error(`ERROR: ${e.message}`);
  process.exit(1);
});
