import type { NextConfig } from 'next';

const bffUrl = (process.env.BFF_URL ?? 'http://localhost:4002').replace(/\/+$/, '');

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
