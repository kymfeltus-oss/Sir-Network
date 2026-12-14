/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  async rewrites() {
    return {
      beforeFiles: [
        { source: '/', destination: '/index.html' },
        { source: '/static/:path*', destination: '/:path*' }
      ]
    };
  }
};

export default nextConfig;
