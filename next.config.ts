import type { NextConfig } from "next";
import { MERGED_ARTICLES } from "./lib/merged-articles";

const nextConfig: NextConfig = {
  // 統合した記事の古い URL は、残した記事へ恒久的に移す（評価とリンクを引き継ぐ。404 にしない）
  async redirects() {
    return [
      ...Object.entries(MERGED_ARTICLES).map(([from, to]) => ({
        source: `/articles/${from}`,
        destination: `/articles/${to}`,
        permanent: true,
      })),
      // NFL の記事一覧（覚えやすい短いURL）
      { source: '/nfl', destination: '/category/nfl', permanent: true },
    ]
  },
  images: {
    minimumCacheTTL: 2592000, // 30日間キャッシュ
    remotePatterns: [
      {
        // 管理画面アップロード画像（Supabase Storage）
        protocol: 'https',
        hostname: '*.supabase.co',
        pathname: '/storage/v1/object/public/**',
      },
    ],
    // 自動パイプライン画像（/images/thumbnails/xxx.jpg）は
    // public/配下のローカル画像のためremotePatterns不要
  },
};

export default nextConfig;
