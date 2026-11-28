import type { NextConfig } from "next";
import path from "path";

// Origin của app admin (server-side, không lộ ra trình duyệt). Dev: Vite :5174; Prod: URL deploy admin.
const ADMIN_ORIGIN = (process.env.ADMIN_ORIGIN || "http://localhost:5174").replace(/\/$/, "");

const config: NextConfig = {
  transpilePackages: ["@shop/shared"],
  // Giữ nguyên "/admin/" (Vite base) — nếu để Next tự bỏ dấu "/" sẽ gây vòng lặp redirect.
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      { source: "/admin", destination: `${ADMIN_ORIGIN}/admin/` },
      { source: "/admin/:path*", destination: `${ADMIN_ORIGIN}/admin/:path*` },
    ];
  },
  turbopack: {
    root: path.resolve(__dirname, "../../"),
  },
  images: {
    remotePatterns: [
      {
        protocol: "http",
        hostname: "localhost",
      },
      {
        protocol: "https",
        hostname: "**",
      },
    ],
  },
};

export default config;
