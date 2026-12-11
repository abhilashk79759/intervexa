/** @type {import('next').NextConfig} */
const nextConfig = {
  // Keep the mutable dev output apart from production builds. Running `next dev`
  // and `next build` against one `.next` folder can leave manifests pointing at
  // chunks produced by the other mode (including the global-error.js 404).
  distDir: process.env.NODE_ENV === 'development' ? '.next-dev' : '.next',
  eslint: {
    ignoreDuringBuilds: true,
  },
  experimental: {
    optimizePackageImports: ['lucide-react'],
  },
  async rewrites() {
    return [
      {
        source: '/candidate/dashboard',
        destination: '/candidate',
      },
      {
        source: '/recruiter/dashboard',
        destination: '/recruiter',
      },
    ];
  },
};

export default nextConfig;
