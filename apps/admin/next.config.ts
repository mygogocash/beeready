import { withPayload } from '@payloadcms/next/withPayload'

const cpus = Number(process.env.NEXT_BUILD_CPUS)

/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: { cpus: Number.isInteger(cpus) && cpus > 0 ? cpus : 1, serverActions: { bodySizeLimit: '3mb' as const } },
  images: {
    localPatterns: [
      {
        pathname: '/api/media/file/**',
      },
    ],
  },
  // Packages with Cloudflare Workers (workerd) specific code
  // Read more: https://opennext.js.org/cloudflare/howtos/workerd
  serverExternalPackages: ['jose'],

  // Your Next.js config here
  webpack: (webpackConfig: any) => {
    webpackConfig.resolve.extensionAlias = {
      '.cjs': ['.cts', '.cjs'],
      '.js': ['.ts', '.tsx', '.js', '.jsx'],
      '.mjs': ['.mts', '.mjs'],
    }

    return webpackConfig
  },
}

export default withPayload(nextConfig, { devBundleServerPackages: false })
