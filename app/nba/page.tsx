export const revalidate = 1800 // 30分。新しい記事は公開時刻から30分以内に一覧へ出る（10分ごとだとサーバーの計算時間を使いすぎるため）

import type { Metadata } from 'next'
import { pageAlternates } from '@/lib/seo'
import Link from 'next/link'
import { getPublishedPosts } from '@/lib/post-queries'
import { ArticleGrid } from '@/app/components/ArticleGrid'

/**
 * 🏀 NBA の入口（連載「COURT VISION」）: NBA の記事（NFL 以外のカテゴリ）と、カテゴリ・今季の数字・チーム・選手への入口
 */
export const metadata: Metadata = {
  title: 'NBA — COURT VISION',
  description: 'NBAを、仮説と数字で解く連載「COURT VISION」。選手分析、チーム分析、戦術、データの記事と、今季の全試合の試合経過から作った図。',
  alternates: pageAlternates('/nba'),
}

const LINKS = [
  { label: '選手分析', href: '/category/player_analysis' },
  { label: 'チーム分析', href: '/category/team_analysis' },
  { label: '戦術', href: '/category/tactics' },
  { label: 'データ', href: '/category/data' },
  { label: '今季の数字', href: '/season' },
  { label: 'チーム', href: '/teams' },
  { label: '選手', href: '/players' },
]

export default async function NbaPage() {
  const posts = (await getPublishedPosts(200)).filter((p) => p.category !== 'nfl').slice(0, 24)

  return (
    <div className="section-gap">
      <div className="container-content">
        <div className="flex items-center gap-3 pb-3 border-b border-border mb-4">
          <div
            className="shrink-0"
            style={{ width: '4px', height: '22px', background: 'var(--accent)', borderRadius: '1px' }}
            aria-hidden="true"
          />
          <h1
            className="font-heading font-bold text-text-primary uppercase"
            style={{ fontSize: '13px', letterSpacing: '0.1em' }}
          >
            NBA — COURT VISION
          </h1>
        </div>
        <nav className="flex flex-wrap gap-2 mb-8" aria-label="NBAのカテゴリ">
          {LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className="px-3 py-1.5 border border-border text-[12px] font-bold text-text-primary hover:text-accent hover:border-accent transition-colors duration-150"
            >
              {l.label}
            </Link>
          ))}
        </nav>
      </div>
      <ArticleGrid posts={posts} title="NBA の記事" eager />
    </div>
  )
}
