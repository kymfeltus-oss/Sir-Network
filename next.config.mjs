/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  async rewrites() {
    return {
      beforeFiles: [
        { source: '/static/:path*', destination: '/:path*' }
      ]
    };
  }
};

export default nextConfig;
