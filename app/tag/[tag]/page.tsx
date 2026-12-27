// 1時間（記事の一覧のキャッシュ lib/post-queries.ts と同じ）。タグの一覧は検索に出さないページ（noindex）で、
// 開くのはほぼクローラーだけのため、10分ごとに作り直すとサーバーの計算時間（Vercel の無料枠 月4時間）を無駄に使う
export const revalidate = 3600

import type { Metadata } from 'next'
import { getPostsByTag, getRecentTaggedPosts } from '@/lib/post-queries'
import { ArticleGrid } from '@/app/components/ArticleGrid'

// ─── 静的パス生成 ─────────────────────────────────────────────

// 公開中の記事に付いた全タグのページをビルドで作る（デプロイ後にクローラーが開くたびにサーバーで組み立てないため）
export async function generateStaticParams() {
  const tags = new Set<string>()
  for (const p of await getRecentTaggedPosts(1000)) for (const t of p.tags ?? []) if (t && !/[/%]/.test(t)) tags.add(t)
  return [...tags].map((tag) => ({ tag }))
}

// ─── メタデータ ───────────────────────────────────────────────

export async function generateMetadata({
  params,
}: {
  params: Promise<{ tag: string }>
}): Promise<Metadata> {
  const { tag } = await params
  const decoded = decodeURIComponent(tag)
  return {
    title: `#${decoded}`,
    description: `「${decoded}」タグの記事一覧`,
    // タグの一覧は記事が数本しかない薄いページが多く、Google が「クロール済み - インデックス未登録」にしていた。
    // 検索には出さず、中の記事へのリンクはたどってもらう（選手・チームは専用ページが受け皿）
    robots: { index: false, follow: true },
  }
}

// ─── ページ ───────────────────────────────────────────────────

export default async function TagPage({
  params,
}: {
  params: Promise<{ tag: string }>
}) {
  const { tag } = await params
  const decoded = decodeURIComponent(tag)
  const posts = await getPostsByTag(decoded)

  return (
    <div className="section-gap">
      {posts.length === 0 ? (
        <div className="container-content">
          <div className="flex items-center gap-3 pb-3 border-b border-border mb-8">
            <div
              className="shrink-0"
              style={{ width: '4px', height: '22px', background: 'var(--accent)', borderRadius: '1px' }}
              aria-hidden="true"
            />
            <h1
              className="font-heading font-bold text-text-primary"
              style={{ fontSize: '13px', letterSpacing: '0.1em' }}
            >
              #{decoded}
            </h1>
          </div>
          <p className="text-text-secondary text-sm py-16 text-center">記事がありません</p>
        </div>
      ) : (
        <ArticleGrid posts={posts} title={`#${decoded}`} eager />
      )}
    </div>
  )
}
