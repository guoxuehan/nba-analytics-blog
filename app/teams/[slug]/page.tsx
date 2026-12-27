// 記事と順位を1時間ごとに作り直す
export const revalidate = 3600
// 30チーム以外のURLは404にする
export const dynamicParams = false

import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArticleGrid } from '@/app/components/ArticleGrid'
import { ConferenceTable } from '@/app/components/StandingsTable'
import { SITE_URL } from '@/lib/constants'
import {
  TEAMS,
  getStandings,
  getTeam,
  getTeamPosts,
  playoffPosition,
  streakLabel,
  type Standing,
  type Team,
} from '@/lib/teams'

export function generateStaticParams() {
  return TEAMS.map((team) => ({ slug: team.slug }))
}

/** いまのシーズン（10月開幕。例: 2026-27） */
function seasonLabel(now = new Date()): string {
  const y = Number(now.toLocaleString('en-US', { timeZone: 'Asia/Tokyo', year: 'numeric' }))
  const m = Number(now.toLocaleString('en-US', { timeZone: 'Asia/Tokyo', month: 'numeric' }))
  const start = m >= 10 ? y : y - 1
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`
}

/** 「12月27日」（日本時間）。順位表を作り直した日 */
function todayJa(now = new Date()): string {
  return now.toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'long', day: 'numeric' })
}

const confShort = (team: Team) => (team.conference === 'East' ? '東' : '西')
const confLabel = (team: Team) => (team.conference === 'East' ? 'イースタン' : 'ウエスタン')
const pct = (s: Standing) => s.winPct.toFixed(3).replace(/^0/, '')

/**
 * 検索結果に出る説明文。「◯◯ 順位」で探した人が、開く前に答えの要点を読めるようにする
 * 例: ウルブズ（ミネソタ・ティンバーウルブズ）は2026-27シーズン、ウエスタン3位（20勝10敗、勝率.667、首位と2.0ゲーム差）。直近10試合7勝3敗、3連勝中。
 */
function describe(team: Team, standing: Standing | undefined, season: string): string {
  if (!standing) return `${team.ja}（${team.en}）の${season}シーズンの順位と分析記事の一覧。`
  const parts = [
    `${team.short}（${team.ja}）は${season}シーズン、${confLabel(team)}${standing.seed}位（${standing.wins}勝${standing.losses}敗、勝率${pct(standing)}、首位と${standing.gamesBehind === '-' ? '0' : standing.gamesBehind}ゲーム差）。`,
  ]
  const recent = [standing.lastTen && `直近10試合${standing.lastTen.replace('-', '勝')}敗`, streakLabel(standing.streak) && `${streakLabel(standing.streak)}中`]
    .filter(Boolean)
    .join('、')
  if (recent) parts.push(`${recent}。`)
  parts.push(`${confLabel(team)}の順位表とチームの分析記事。`)
  return parts.join('')
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params
  const team = getTeam(slug)
  if (!team) return { title: 'チームが見つかりません' }
  const standing = (await getStandings()).find((s) => s.teamSlug === team.slug)
  const season = seasonLabel()
  // タイトルに答え（何位・何勝何敗）と日付を入れる。順位表が取れないときは従来どおり
  const title = standing
    ? `${team.ja}の順位：${confShort(team)}${standing.seed}位・${standing.wins}勝${standing.losses}敗（${todayJa()}時点）`
    : `${team.ja}の順位・分析記事`
  const description = describe(team, standing, season)
  return {
    title,
    description,
    alternates: {
      canonical: `${SITE_URL}/teams/${team.slug}`,
      // alternates はレイアウトの値を丸ごと上書きするため、RSS もここで指定し直す
      types: { 'application/rss+xml': `${SITE_URL}/feed.xml` },
    },
    openGraph: { title, description, url: `${SITE_URL}/teams/${team.slug}` },
  }
}

export default async function TeamPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const team = getTeam(slug)
  if (!team) notFound()

  const [standings, posts] = await Promise.all([getStandings(), getTeamPosts(team, 20)])
  const standing = standings.find((s) => s.teamSlug === team.slug)
  const season = seasonLabel()
  const position = standing ? playoffPosition(standing, standings) : undefined

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SportsTeam',
    name: team.en,
    alternateName: [team.ja, team.short],
    sport: 'Basketball',
    memberOf: { '@type': 'SportsOrganization', name: 'NBA' },
    url: `${SITE_URL}/teams/${team.slug}`,
  }

  const stats = standing
    ? [
        { label: `${confLabel(team)}順位`, value: `${standing.seed}位` },
        { label: '成績', value: `${standing.wins}勝${standing.losses}敗` },
        { label: '勝率', value: pct(standing) },
        { label: '首位とのゲーム差', value: standing.gamesBehind },
        standing.lastTen && { label: '直近10試合', value: standing.lastTen.replace('-', '勝') + '敗' },
        streakLabel(standing.streak) && { label: '連勝・連敗', value: streakLabel(standing.streak)! },
        standing.home && { label: 'ホーム', value: standing.home.replace('-', '勝') + '敗' },
        standing.road && { label: 'アウェイ', value: standing.road.replace('-', '勝') + '敗' },
        standing.pointsFor !== undefined &&
          standing.pointsAgainst !== undefined && {
            label: '平均得点・失点',
            value: `${standing.pointsFor.toFixed(1)}・${standing.pointsAgainst.toFixed(1)}`,
          },
      ].filter((x): x is { label: string; value: string } => Boolean(x))
    : []

  return (
    <>
      <script
        type="application/ld+json"
        // `<` をエスケープして、スクリプト注入を防ぐ（Next.js の JSON-LD ガイドに従う）
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
      />

      <header className="border-b border-border">
        <div className="container-content py-8 md:py-10">
          <Link href="/teams" className="text-text-secondary hover:text-text-primary font-body" style={{ fontSize: '12px' }}>
            ← 全30チーム
          </Link>
          <h1
            className="font-heading font-bold text-text-primary mt-3"
            style={{ fontSize: 'clamp(28px, 4vw, 40px)', letterSpacing: '-0.01em', lineHeight: 1.15 }}
          >
            {team.ja}の順位
          </h1>
          <p className="text-text-secondary font-body mt-1" style={{ fontSize: '14px' }}>
            {team.en} ／ {confLabel(team)}・カンファレンス {team.division}地区 ／ {season}シーズン
          </p>

          {standing && (
            <>
              <p className="text-text-primary font-body mt-5" style={{ fontSize: '16px', lineHeight: 1.7 }}>
                {team.short}は{todayJa()}時点で{confLabel(team)}{standing.seed}位（{standing.wins}勝{standing.losses}敗）。
                {position && <>{position}。</>}
              </p>
              <dl className="grid grid-cols-2 sm:grid-cols-3 md:flex md:flex-wrap gap-x-8 gap-y-3 mt-5 font-body">
                {stats.map((item) => (
                  <div key={item.label}>
                    <dt className="text-text-secondary" style={{ fontSize: '11px' }}>{item.label}</dt>
                    <dd className="text-text-primary font-bold tabular-nums" style={{ fontSize: '20px' }}>{item.value}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        </div>
      </header>

      {standing && (
        <section className="container-content pt-8">
          <ConferenceTable
            conference={team.conference}
            label={`${confLabel(team)}・カンファレンスの順位`}
            standings={standings}
            highlight={team.slug}
          />
          <p className="text-text-secondary font-body -mt-6 mb-2" style={{ fontSize: '12px', lineHeight: 1.8 }}>
            1〜6位がプレーオフに直接進み、7〜10位はプレイイン・トーナメントで残り2枠を争います。順位はESPNの公開データをもとに1時間ごとに更新しています。
          </p>
          <ul className="font-body mt-3 space-y-1" style={{ fontSize: '13px' }}>
            {[
              { href: '/articles/nba-games-behind-formula-win-percentage', text: 'ゲーム差の計算式と、順位が勝率で決まる理由' },
              { href: '/articles/nba-standings-tiebreaker-same-record-different-seed', text: '同じ勝敗で並んだときの順位の決め方' },
              { href: '/articles/nba-play-in-tournament-explained-format-and-purpose', text: 'プレイイン・トーナメントの仕組み' },
            ].map((l) => (
              <li key={l.href}>
                <Link href={l.href} className="text-text-primary underline decoration-border underline-offset-4 hover:text-accent hover:decoration-accent">
                  {l.text}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {posts.length > 0 ? (
        <ArticleGrid posts={posts} title={`${team.short}の記事`} />
      ) : (
        <div className="container-content py-16">
          <p className="text-text-secondary text-sm text-center">{team.ja}の記事はまだありません。</p>
        </div>
      )}
    </>
  )
}
