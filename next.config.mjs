// One id per build, inlined into the client bundle (NEXT_PUBLIC_BUILD_ID) and served by
// /api/version -- UpdateBanner compares the two to tell an open tab it is stale.
// Set on process.env first so every config evaluation in a build sees the same value.
process.env.NEXT_PUBLIC_BUILD_ID ||= process.env.VERCEL_GIT_COMMIT_SHA || String(Date.now())

/** @type {import('next').NextConfig} */
const nextConfig = {
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
}

export default nextConfig
