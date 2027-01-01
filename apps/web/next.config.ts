import type { NextConfig } from 'next';

// Use the loopback IPv4 address explicitly so the proxy never resolves `localhost` to ::1.
const bffUrl = (process.env.BFF_URL ?? 'http://127.0.0.1:4002').replace(/\/+$/, '');

const nextConfig: NextConfig = {
  transpilePackages: ['@mcp/shared'],
  reactStrictMode: true,
  poweredByHeader: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
  async rewrites() {
    return [
      {
        source: '/backend/:path*',
        destination: `${bffUrl}/:path*`,
      },
    ];
  },
};

export default nextConfig;
