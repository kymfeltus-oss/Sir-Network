/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  async redirects() {
    return [
      { source: '/index.html', destination: '/', permanent: false },
      { source: '/contact', destination: '/support', permanent: false },
    ];
  },
  async headers() {
    // Apple reads this file, which has no extension, only as JSON.
    return [{ source: '/.well-known/apple-app-site-association', headers: [{ key: 'Content-Type', value: 'application/json' }] }];
  },
  async rewrites() {
    return {
      beforeFiles: [
        { source: '/static/:path*', destination: '/:path*' }
      ]
    };
  }
};

export default nextConfig;
