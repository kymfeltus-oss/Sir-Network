/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // The image resizer keeps its copies for hours without asking who may still see them, so it may only read the site's own
  // artwork, never a member's files.
  images: { localPatterns: [{ pathname: '/assets/**', search: '' }] },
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
