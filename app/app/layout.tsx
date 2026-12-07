import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Diligence Races — Solana devnet",
  description:
    "Multi-outcome prediction markets di pm-AMM (Solana devnet) dengan memo diligence AI per outcome. Devnet saja — bukan dana asli.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="id">
      <body>
        <header className="topbar">
          <a href="/">
            <strong>Diligence Races</strong>
          </a>
          <span className="badge badge-devnet">Solana Devnet</span>
        </header>
        <main className="container">{children}</main>
        <footer className="footer">
          Devnet saja — mUSDC dan SOL di sini bukan dana asli. Program pm-AMM:{" "}
          <code>GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y</code>
        </footer>
      </body>
    </html>
  );
}
