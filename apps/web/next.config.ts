import type { NextConfig } from 'next';

// Development: the browser reaches the BFF through Next's same-origin rewrite (/backend/*).
// Production: `next build` produces a static export that the backend host serves while
// mounting the BFF itself at /backend (no Next.js server needed at runtime).
const bffUrl = (process.env.BFF_URL ?? 'http://127.0.0.1:4002').replace(/\/+$/, '');

const nextConfig: NextConfig = {
  transpilePackages: ['@mcp/shared'],
  reactStrictMode: true,
  poweredByHeader: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  ...(process.env.NODE_ENV === 'development'
    ? {
        async rewrites() {
          return [{ source: '/backend/:path*', destination: `${bffUrl}/:path*` }];
        },
      }
    : {}),
};

export default nextConfig;
