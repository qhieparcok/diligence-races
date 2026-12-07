// Use the webpack bundled inside Next.js itself (no separate webpack dep —
// a standalone webpack@5 install conflicts with Next's internal copy and
// breaks ProvidePlugin at build time).
import webpack from "next/dist/compiled/webpack/webpack-lib.js";

/** @type {import('next').NextConfig} */
const nextConfig = {
  // @solana/web3.js and @anchor-lang/core expect a Node-style Buffer in the
  // browser. Provide it via webpack; no other Node polyfills are needed.
  webpack: (config) => {
    config.resolve.fallback = { ...config.resolve.fallback, fs: false };
    config.plugins.push(
      new webpack.ProvidePlugin({ Buffer: ["buffer", "Buffer"] }),
    );
    return config;
  },
};

export default nextConfig;
