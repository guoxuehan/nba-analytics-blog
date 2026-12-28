// 1時間（記事の一覧のキャッシュ lib/post-queries.ts と同じ）。タグの一覧は検索に出さないページ（noindex）で、
// 開くのはほぼクローラーだけのため、10分ごとに作り直すとサーバーの計算時間（Vercel の無料枠 月4時間）を無駄に使う
export const revalidate = 3600

import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getPostsByTag, getRecentTaggedPosts } from '@/lib/post-queries'
import { tagFromKey, tagKey } from '@/lib/tag-url'
import { ArticleGrid } from '@/app/components/ArticleGrid'

// URL はタグを英数字にした key（lib/tag-url.ts）。日本語のパスだと Vercel で配信時に落ちるため

// ─── 静的パス生成 ─────────────────────────────────────────────

// 公開中の記事に付いた全タグのページをビルドで作る（デプロイ後にクローラーが開くたびにサーバーで組み立てないため）
export async function generateStaticParams() {
  const tags = new Set<string>()
  for (const p of await getRecentTaggedPosts(1000)) for (const t of p.tags ?? []) if (t) tags.add(t)
  return [...tags].map((tag) => ({ key: tagKey(tag) }))
}

// ─── メタデータ ───────────────────────────────────────────────

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }): Promise<Metadata> {
  const { key } = await params
  const tag = tagFromKey(key)
  if (!tag) return {}
  return {
    title: `#${tag}`,
    description: `「${tag}」タグの記事一覧`,
    // タグの一覧は記事が数本しかない薄いページが多く、Google が「クロール済み - インデックス未登録」にしていた。
    // 検索には出さず、中の記事へのリンクはたどってもらう（選手・チームは専用ページが受け皿）
    robots: { index: false, follow: true },
  }
}

// ─── ページ ───────────────────────────────────────────────────

export default async function TagPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params
  const tag = tagFromKey(key)
  if (!tag) notFound()
  const posts = await getPostsByTag(tag)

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
              #{tag}
            </h1>
          </div>
          <p className="text-text-secondary text-sm py-16 text-center">記事がありません</p>
        </div>
      ) : (
        <ArticleGrid posts={posts} title={`#${tag}`} eager />
      )}
    </div>
  )
}
