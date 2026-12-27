import type { NextConfig } from "next";
import { MERGED_ARTICLES } from "./lib/merged-articles";

/** 本番のサイトのアドレス（https://sports-academia.com） */
const PRIMARY_ORIGIN = new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'https://sports-academia.com').origin;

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
      // 本番の別アドレス（nba-analytics-blog.vercel.app など）で来たアクセスは、恒久的に本来のアドレスへ移す。
      // 同じページが2つのアドレスで見えると、Google が vercel.app のほうを正規ページに選んでしまうため（SEO点検 #206）。
      // 本番のビルドだけに入れる（プレビューの vercel.app は移さない）。
      // 以前は proxy.ts で全ページに対して判定していたが、サーバーの計算時間を使うため、配信側の転送にした
      ...(process.env.VERCEL_ENV === 'production'
        ? [{
            source: '/:path*',
            has: [{ type: 'host' as const, value: '.*\\.vercel\\.app' }],
            destination: `${PRIMARY_ORIGIN}/:path*`,
            permanent: true,
          }]
        : []),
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
