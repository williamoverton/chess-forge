/** @type {import('next').NextConfig} */
const config = {
  poweredByHeader: false,
  devIndicators: false,
  skipTrailingSlashRedirect: true,
  serverExternalPackages: ['quickjs-emscripten', '@earendil-works/pi-durable', '@earendil-works/pi-ai', '@earendil-works/chord', '@earendil-works/pi-schema'],
  outputFileTracingExcludes: { '/*': ['./data/**', './.env', './.env.*'] },
  async headers() {
    return [
      { source: '/:path*', headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'X-Frame-Options', value: 'DENY' },
      ] },
      { source: '/api/:path*', headers: [{ key: 'Content-Security-Policy', value: "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'" }] },
      { source: '/art/:path*', headers: [{ key: 'Content-Security-Policy', value: "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'" }] },
    ];
  },
};
export default config;
