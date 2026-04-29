#!/bin/bash

# FlowLedger 安全开发脚本 - 规避 Next.js 常见问题

set -e

echo "🧹 清理 Next.js 缓存..."
rm -rf .next
rm -rf node_modules/.cache

echo "🔄 清理 TypeScript 缓存..."
rm -f tsconfig.tsbuildinfo

echo "📦 重新安装依赖..."
npm install

echo "✅ 类型检查..."
npx tsc --noEmit

echo "🚀 启动开发服务器..."
export NODE_OPTIONS="--max-old-space-size=4096"
npm run dev

echo "✨ 开发服务器运行中..."
echo "   打开 http://localhost:3000"
echo ""
echo "💡 遇到问题？"
echo "   1. 保存文件后等待 5 秒"
echo "   2. 刷新浏览器（Cmd+Shift+R 强制刷新）"
echo "   3. 检查终端是否有错误信息"
