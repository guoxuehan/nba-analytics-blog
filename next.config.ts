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
    // Vercel の画像最適化（/_next/image）を使わず、元画像をそのまま配信する。
    // Hobby の無料枠（月5,000変換）を超えると、まだ作られていないサイズは
    // 402 になり記事画像が出なくなるため（2026-12-14 に発生）。
    // 元画像は自動パイプラインで 1200x630 / 600x600 / 900x560 に揃えてあり、
    // 中央値は 11〜57KB（最大 約240KB）なので、そのまま出しても重くなりすぎない。
    // 有料プランに上げて最適化を戻すときは、この行を消す。
    unoptimized: true,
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
