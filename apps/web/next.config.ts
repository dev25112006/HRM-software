import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';
import path from 'node:path';

const nextConfig = (phase: string): NextConfig => {
  const configuredApiHostPort = process.env.API_INTERNAL_HOSTPORT?.trim();
  const configuredApiUrl =
    process.env.API_PROXY_URL?.trim() ||
    (configuredApiHostPort
      ? `http://${configuredApiHostPort}`
      : process.env.API_INTERNAL_URL?.trim() || 'http://127.0.0.1:4000');

  let apiInternalOrigin: string;
  try {
    const apiUrl = new URL(configuredApiUrl);
    if (
      !['http:', 'https:'].includes(apiUrl.protocol) ||
      apiUrl.username ||
      apiUrl.password ||
      apiUrl.pathname !== '/' ||
      apiUrl.search ||
      apiUrl.hash
    ) {
      throw new Error();
    }
    apiInternalOrigin = apiUrl.origin;
  } catch {
    throw new Error('API_PROXY_URL must be a valid HTTP or HTTPS origin without credentials, path, query, or fragment.');
  }
  let publicOrigin: string | undefined;
  if (phase !== PHASE_DEVELOPMENT_SERVER) {
    const configuredAppUrl = process.env.NEXT_PUBLIC_URL?.trim() || process.env.RENDER_EXTERNAL_URL?.trim();
    if (!configuredAppUrl) {
      throw new Error('Set NEXT_PUBLIC_URL or use a Render build that provides RENDER_EXTERNAL_URL.');
    }
    try {
      const appUrl = new URL(configuredAppUrl);
      if (appUrl.protocol !== 'https:' || appUrl.username || appUrl.password || appUrl.pathname !== '/' || appUrl.search || appUrl.hash) throw new Error();
      publicOrigin = appUrl.origin;
    } catch {
      throw new Error('NEXT_PUBLIC_URL must be an HTTPS app origin without credentials, path, query, or fragment for production builds.');
    }
  }

  const developmentConnectSources = phase === PHASE_DEVELOPMENT_SERVER
    ? ' http://localhost:* ws://localhost:* http://127.0.0.1:* ws://127.0.0.1:*'
    : '';

  return {
    ...(publicOrigin ? { env: { NEXT_PUBLIC_URL: publicOrigin, NEXT_PUBLIC_API_BASE_URL: `${publicOrigin}/api-backend` } } : {}),
    reactStrictMode: true,
    poweredByHeader: false,
    compress: true,
    eslint: { ignoreDuringBuilds: true },
    typescript: { ignoreBuildErrors: true },
    images: { formats: ['image/avif', 'image/webp'] },
    experimental: { optimizePackageImports: ['lucide-react'] },
    async headers() {
      const headers = [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'Permissions-Policy', value: 'camera=(self), geolocation=(self), microphone=()' },
        {
          key: 'Content-Security-Policy',
          value: `default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data: https:; connect-src 'self' https: wss:${developmentConnectSources}`,
        },
      ];
      if (phase !== PHASE_DEVELOPMENT_SERVER) {
        headers.push({ key: 'Strict-Transport-Security', value: 'max-age=31536000' });
      }
      return [{ source: '/:path*', headers }];
    },
    // Isolate both modes from stale, unreadable Next output on this OneDrive path.
    distDir: process.env.HRM_NEXT_DIST_DIR ?? (phase === PHASE_DEVELOPMENT_SERVER ? '.next-development' : '.next-production'),
    outputFileTracingRoot: path.join(__dirname, '../..'),
    async rewrites() {
      return [
        { source: '/api-backend/:path*', destination: `${apiInternalOrigin}/:path*` },
        { source: '/socket.io/:path*', destination: `${apiInternalOrigin}/socket.io/:path*` },
      ];
    },
  };
};

export default nextConfig;
