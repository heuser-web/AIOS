import path from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  reactStrictMode: true,
  // Workspace packages ship TypeScript source; Next compiles them in place.
  transpilePackages: ['@aios/agents', '@aios/memory', '@aios/policies', '@aios/portfolio'],
  // NDJSON and SSE must reach the browser as they are written, not gzip-buffered.
  compress: false,
  poweredByHeader: false,
  devIndicators: false,
  outputFileTracingRoot: path.join(__dirname, '../..'),
  eslint: { ignoreDuringBuilds: true },
  // Local Whisper: the ONNX runtime is a native addon and must load from node_modules, not a bundle.
  serverExternalPackages: ['@anthropic-ai/sdk', '@huggingface/transformers', 'onnxruntime-node', 'sharp', 'mongodb'],
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Permissions-Policy', value: 'microphone=(self), camera=(), geolocation=()' },
          // The hosted HQ is HTTPS-only (Render terminates TLS); a Mac build on 127.0.0.1 never sends this.
          ...(process.env.AIOS_HOSTED === '1' ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }] : []),
        ],
      },
    ];
  },
};

export default config;
