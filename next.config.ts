import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Vercel(VERCEL=1)에서 빌드하면 서버가 Python/크롬을 실행할 수 없으므로
  // 접속한 사람 PC의 실행 프로그램(naver_login/agent.py, 127.0.0.1:8765)으로 실행
  env: {
    NEXT_PUBLIC_USE_AGENT: process.env.VERCEL ? "1" : "0",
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
