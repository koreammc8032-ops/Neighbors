import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Vercel(VERCEL=1)에서 빌드하면 데모 모드: Python/크롬을 실행할 수 없으므로 가짜 로그로 동작
  env: {
    NEXT_PUBLIC_DEMO_MODE: process.env.VERCEL ? "1" : "0",
  },
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
