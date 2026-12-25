import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  output: "standalone",
  // 允许在 dev server 运行时用独立目录做生产构建，避免 .next 被占用
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  async redirects() {
    return [
      { source: "/tutorial", destination: "/help", permanent: true },
      { source: "/douyin", destination: "/video-copy?platform=douyin", permanent: true },
      { source: "/xiaohongshu", destination: "/video-copy?platform=xiaohongshu", permanent: true },
    ];
  },
};

export default nextConfig;
