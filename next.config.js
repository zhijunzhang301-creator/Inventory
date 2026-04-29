/** @type {import('next').NextConfig} */
const nextConfig = {
  // 禁用严格模式的双重渲染（在开发时会导致问题）
  reactStrictMode: false,
  
  // 改进文件监听
  webpack: (config, { isServer }) => {
    config.watchOptions = {
      poll: 1000,
      aggregateTimeout: 300,
      ignored: ['**/node_modules', '**/.next', '**/.git']
    }
    return config
  },
  
  // 禁用 SWC 最小化（有时会导致问题）
  swcMinify: true,
  
  // 禁用 Fast Refresh 的激进特性
  experimental: {
    optimizePackageImports: ['@supabase/supabase-js'],
  }
}

module.exports = nextConfig
