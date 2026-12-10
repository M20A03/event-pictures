import type { NextConfig } from "next";

const RAILWAY_URL =
  process.env.RAILWAY_BACKEND_URL || "https://event-pictures-production.up.railway.app";

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${RAILWAY_URL}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
