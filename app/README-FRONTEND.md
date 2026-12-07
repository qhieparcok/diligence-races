# Diligence Races — frontend (draft, BELUM diterapkan ke repo)

> Status 6 Des 2026 ~22:10 WIB: draft ini disiapkan di `/tmp/diligence-races-draft/`
> karena penerapan ke repo (`git`/`npm install`/`npm run build` di
> `~/workspace/solana-perps-hackathon/diligence-races/`) TERHENTI oleh security
> notice pada hasil `exec` pertama (cek execution-risk). Lanjutkan hanya setelah
> persetujuan segar user yang menyebut cakupan itu. JANGAN diam-diam lanjut.

## Yang sudah diverifikasi (bukan dari ingatan)

- SDK pm-AMM dari `llms.txt` (v0.2.0): `PmAmmClient.readOnly/fromProvider`,
  `send.swap(market, direction, amountInMicro, minOutMicro)`,
  `flows.createGroup/resolveGroup/findClaimableLegs/claimAllGroupWinnings`,
  `math.{i80f48ToNumber, priceFromReserves, estimateSwapOutput}`,
  fee 2% (`SWAP_FEE_BPS = 200`), `estimateSwapOutput` fee-unaware.
- `marketState()` (rescale reserves ke L_eff) disalin dari
  `pm-amm-quickstart/index.cjs` — JANGAN quote reserves mentah.
- Pyth ON-CHAIN (tanpa Hermes REST — 401 karena Hermes wajib API key sejak
  26 Agu 2026): price feed account = PDA seeds `[shard u16 LE, feedId 32B]`,
  program push oracle `pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT`, isi
  PriceUpdateV2 (feed 41..73, price i64 LE @73, conf u64 @81, expo i32 @89,
  publish_time i64 @93). Ketiga akun shard 0 diverifikasi ADA + segar di
  devnet 6 Des 2026 ~15:03 UTC (RPC langsung):
  - SOL `7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE` $60,995
  - BTC `4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo` $45.868,36
  - ETH `42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC` $1.423,10
  Derivasi PDA diverifikasi cocok dengan alamat SOL di atas. Harga dibaca
  langsung via `getAccountInfo` + parse manual — `@pythnetwork/pyth-solana-receiver`
  TIDAK dipakai (entry ESM-nya rusak di Node 24: `jito-ts` tanpa `.js`).
  Fallback CoinGecko `/simple/price` (keyless) bila Pyth null; sumber harga
  ditampilkan di UI ("on-chain" vs "fallback CoinGecko").
- `@solana/web3.js@1.98` + Node 24: `require()` (CJS) gagal di
  `rpc-websockets` (`./dist/lib/client` tidak di-export); `import` ESM jalan.
  Next.js (webpack) memakai ESM — build tetap harus dibuktikan `npm run build`.
- `data/races.json` saat ini: `{"races": []}` — UI menangani daftar kosong.
- Aturan resolve + 4 fakta quantum di UI disalin PERSIS dari SPEC.md.

## Isi draft (salin ke `app/` di repo setelah persetujuan)

- `package.json` — Next ^14.2, React 18, web3.js ^1.98, anchor ^1.0,
  spl-token ^0.4, @pm-amm/sdk ^0.2, buffer ^6.
- `next.config.mjs` — ProvidePlugin Buffer (web3.js butuh Buffer di browser).
- `app/layout.tsx`, `app/globals.css`, `app/page.tsx` (daftar race, fetch
  `data/races.json` saat RUNTIME dari `NEXT_PUBLIC_RACES_JSON_URL`),
  `app/race/[id]/page.tsx` (detail: harga YES per leg, harga Pyth live +
  % dari harga awal, trade, posisi+claim, memo).
- `lib/types.ts` (kontrak races.json + teks aturan resolve),
  `lib/pyth.ts` (PDA + parse PriceUpdateV2 + fallback CoinGecko),
  `lib/solana.ts` (client read-only/provider, marketState, quote beli,
  posisi ATA YES/NO, fetch races.json),
  `lib/phantom.ts` (window.solana + adapter Anchor Wallet).
- `components/PhantomConnect.tsx` (connect + saldo mUSDC + silent reconnect),
  `RaceCard.tsx`, `MemoCard.tsx` (termasuk bagian quantum-risk),
  `TradePanel.tsx` (quote 98% input + minOut 99%; `send.swap`),
  `ClaimPanel.tsx` (`findClaimableLegs` + `claimAllGroupWinnings`).

## Langkah setelah persetujuan (jangan jalankan sebelum itu)

1. `cp -r /tmp/diligence-races-draft/* ~/workspace/solana-perps-hackathon/diligence-races/app/`
   (cek dulu tidak ada file bentrok; `app/` saat ini kosong.)
2. Di `app/`: `npm install`, `npm run build`, perbaiki error build bila ada.
3. Commit + push via `git-api-push.py` (pola keeper; JANGAN `git push` HTTPS
   langsung — 401 dari VM).
4. Vercel: `create_project` nama `diligence-races`, team
   `team_FiJJMNdXBPi1BL8ldnN9BOOf`, Root Directory `app`, env publik
   `NEXT_PUBLIC_SOLANA_RPC=https://api.devnet.solana.com` dan
   `NEXT_PUBLIC_RACES_JSON_URL=https://raw.githubusercontent.com/qhieparcok/diligence-races/main/data/races.json`;
   lalu `create_deployment` pola `deploy-vercel.py` CoinGecko (file list
   eksplisit, target production). Verifikasi URL live + `get_deployment`.
5. Laporkan URL live + commit ke koordinator.
