import type { NextConfig } from 'next';
import { fileURLToPath } from 'node:url';

const API_URL = process.env.API_URL ?? 'http://localhost:3000';

const config: NextConfig = {
  output: 'standalone',
  // Monorepo: el build standalone incluye los paquetes del workspace.
  outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
  reactStrictMode: true,
  poweredByHeader: false,
  // No generar AGENTS.md en cada `next dev`.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // La app web habla con la API por el mismo origen: /api/v1 se reenvía a la API.
  // API_URL se fija al compilar; en producción el balanceador también puede enrutar /api/v1 directo.
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${API_URL}/api/v1/:path*` }];
  },
  async headers() {
    return [
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
    ];
  },
};

export default config;
