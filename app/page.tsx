export const revalidate = 1800 // 30分。新しい記事は公開時刻から30分以内に一覧へ出る（10分ごとだとサーバーの計算時間を使いすぎるため。Vercel の無料枠 月4時間）

import { Suspense } from 'react'
import { getPublishedPosts } from '@/lib/post-queries'
import { HeroArticle } from '@/app/components/HeroArticle'
import { ArticleGrid } from '@/app/components/ArticleGrid'
import { CategorySection } from '@/app/components/CategorySection'
import type { Metadata } from 'next'
import { SITE_URL } from '@/lib/constants'
import { pageAlternates } from '@/lib/seo'

// タイトル・説明はレイアウトの既定値を使い、canonical だけ指定する
export const metadata: Metadata = {
  alternates: pageAlternates('/'),
}

// ─── スケルトン（Suspense フォールバック） ────────────────────

function HeroSkeleton() {
  return (
    <div
      className="w-full bg-bg-secondary animate-pulse"
      style={{ height: 'clamp(480px, 62vh, 660px)' }}
    />
  )
}

function GridSkeleton() {
  return (
    <div className="container-content section-gap">
      <div className="h-6 w-24 bg-bg-secondary rounded animate-pulse mb-6" />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {[1, 2].map((i) => (
          <div key={i} className="card overflow-hidden">
            <div className="bg-bg-secondary animate-pulse" style={{ paddingBottom: '56.25%' }} />
            <div className="p-5 space-y-3">
              <div className="h-3 w-16 bg-bg-secondary rounded animate-pulse" />
              <div className="h-5 bg-bg-secondary rounded animate-pulse" />
              <div className="h-4 bg-bg-secondary rounded animate-pulse w-4/5" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ─── データフェッチ＋レンダリング（Server Component） ─────────

async function HomeContent() {
  const posts = await getPublishedPosts(20)

  const hero = posts[0]
  const gridPosts = posts.slice(1, 9)

  const playerPosts  = posts.filter((p) => p.category === 'player_analysis')
  const tacticsPosts = posts.filter((p) => p.category === 'tactics')
  const dataPosts    = posts.filter((p) => p.category === 'data')
  const nflPosts     = posts.filter((p) => p.category === 'nfl')

  return (
    <>
      {hero && <HeroArticle post={hero} />}

      <ArticleGrid posts={gridPosts} title="LATEST ARTICLES" />

      <CategorySection
        title="NBA 選手分析"
        href="/category/player_analysis"
        posts={playerPosts.slice(0, 4)}
        layout="grid"
      />

      <CategorySection
        title="NBA 戦術"
        href="/category/tactics"
        posts={tacticsPosts.slice(0, 4)}
        layout="scroll"
      />

      <CategorySection
        title="NBA データ"
        href="/category/data"
        posts={dataPosts.slice(0, 4)}
        layout="scroll"
      />

      {nflPosts.length > 0 && (
        <CategorySection title="NFL" href="/category/nfl" posts={nflPosts.slice(0, 4)} layout="scroll" />
      )}
    </>
  )
}

// ─── ページエントリ ──────────────────────────────────────────

/** Google の検索結果に出すサイト名（トップページの WebSite 構造化データから決まる） */
const websiteLd = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'SPORTS ACADEMIA',
  alternateName: ['スポーツアカデミア', 'sports-academia.com'],
  url: `${SITE_URL}/`,
}

export default function HomePage() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteLd) }} />
      {/* タグラインバー — Suspense外で確実にヘッダー直下に表示 */}
      <div
        className="w-full border-b border-border"
        style={{ background: 'var(--bg-secondary)', padding: '12px 0' }}
      >
        <p
          className="text-center font-heading font-bold uppercase text-text-primary"
          style={{ fontSize: '20px', letterSpacing: '0.14em', lineHeight: 1.2 }}
        >
          Beyond the Box Score
        </p>
        <p
          className="text-center font-body text-text-secondary"
          style={{ fontSize: '13px', letterSpacing: '0.04em', marginTop: '4px', padding: '0 16px' }}
        >
          {/* 狭い画面では句の切れ目で折り返す */}
          <span className="inline-block">戦略コンサル × 物理学PhD。</span>
          <span className="inline-block">スポーツを、仮説と数字で解く。</span>
        </p>
      </div>

      <Suspense fallback={<HeroSkeleton />}>
        <Suspense fallback={<GridSkeleton />}>
          <HomeContent />
        </Suspense>
      </Suspense>
    </>
  )
}
