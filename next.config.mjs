/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  async redirects() {
    return [
      { source: '/index.html', destination: '/', permanent: false },
      { source: '/contact', destination: '/support', permanent: false },
    ];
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
