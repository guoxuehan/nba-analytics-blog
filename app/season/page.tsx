import type { Metadata } from 'next'
import { pageAlternates } from '@/lib/seo'
import Link from 'next/link'
import { unstable_cache } from 'next/cache'
import { getSupabase } from '@/lib/supabase'
import { VizBlockStatic as VizBlock } from '@/app/components/VizBlockStatic'
import comeback from '@/data/viz/comeback.json'
import decidedAt from '@/data/viz/decided-at.json'
import possessions from '@/data/viz/possessions.json'
import scoringClock from '@/data/viz/scoring-clock.json'

/**
 * 📊 データで見る今季: 全試合の試合経過から作った図（作品型の図）を1ページに集める。
 * 図のデータは毎日の集計で更新される。各図の下に、その図を使った記事へのリンクを置く
 */
export const revalidate = 3600

const SEASON = (possessions as { season: string }).season

export const metadata: Metadata = {
  title: `データで見るNBA ${SEASON}シーズン`,
  description: `NBA ${SEASON}シーズンの全試合の試合経過を集計。攻撃の何%が0点で終わるか、第4Qの何点差なら逆転されないか、試合はいつ決まるか、得点はどの時間帯に入るかを、毎日更新の図で示す。`,
  alternates: pageAlternates('/season'),
}

// ─── 図ごとの「答え」（その日のデータから計算） ─────────────────

type Possessions = { n: number; ptsHist: number[]; games: string[]; outcomes: Record<string, { n: number; pts: number }> }
type Comeback = { games: number; cells: { left: number; lo: number; n: number; won: number }[] }
type DecidedAt = { decided: { t: number; ot: boolean }[] }
type ScoringClock = { games: string[] }

const pct = (a: number, b: number) => (b ? ((a / b) * 100).toFixed(1) : '0')

function possessionAnswer(): string {
  const d = possessions as Possessions
  const pts = Object.values(d.outcomes).reduce((s, o) => s + o.pts, 0)
  return `攻撃の${pct(d.ptsHist[0], d.n)}%は0点で終わる。1回の攻撃の平均は${(pts / Math.max(1, d.n)).toFixed(2)}点。`
}

function comebackAnswer(): string {
  const d = comeback as Comeback
  const late = d.cells.filter((c) => c.left === 6 && c.lo >= 10).reduce((a, c) => ({ n: a.n + c.n, won: a.won + c.won }), { n: 0, won: 0 })
  const close = d.cells.find((c) => c.left === 1 && c.lo === 1)
  return (
    `第4Q残り6分で10点差以上を追った${late.n}試合のうち、逆転は${late.won}試合。` +
    (close ? `残り1分でも1〜3点差なら、${pct(close.won, close.n)}%が逆転している。` : '')
  )
}

function decidedAnswer(): string {
  const d = decidedAt as DecidedAt
  const early = d.decided.filter((g) => !g.ot && g.t < 24 * 60).length
  return `${pct(early, d.decided.length)}%の試合は、前半のうちに勝者が最後のリードを奪い、そのまま逃げ切っている。`
}

const SECTIONS = [
  { viz: 'possession-outcomes', question: 'NBAの攻撃は、何回に1回点になるのか', answer: possessionAnswer },
  { viz: 'comeback-map', question: '第4Qの何点差なら、もう逆転されないのか', answer: comebackAnswer },
  { viz: 'decided-at', question: '試合は、いつ決まっているのか', answer: decidedAnswer },
  { viz: 'scoring-clock', question: '得点は、試合のどの時間帯に入るのか', answer: () => 'クォーター終了前の15秒に、ほかの時間帯より多くの得点が入っている（図の中央の数字が、ふだんの15秒との差）。' },
] as const

// ─── その図を使った記事 ───────────────────────────────────────

type ArticleRef = { slug: string; title: string; published_at: string | null }

// 本文の検索はデータベースに重いので、結果を6時間使い回す
const articlesByViz = unstable_cache(async (): Promise<Record<string, ArticleRef[]>> => {
  const out: Record<string, ArticleRef[]> = {}
  try {
    const { data } = await getSupabase()
      .from('articles')
      .select('slug, title, published_at, content')
      .eq('published', true)
      .lte('published_at', new Date().toISOString())
      .ilike('content', '%:::viz %')
      .order('published_at', { ascending: false })
      .limit(100)
    for (const a of (data ?? []) as (ArticleRef & { content: string })[]) {
      for (const m of a.content.matchAll(/^:::viz[ \t]+([a-z0-9-]+)/gm)) {
        const list = (out[m[1]] ??= [])
        if (!list.some((x) => x.slug === a.slug)) list.push({ slug: a.slug, title: a.title, published_at: a.published_at })
      }
    }
  } catch {
    /* 記事が取れなくても図は出す */
  }
  return out
}, ['articles-by-viz-v1'], { revalidate: 21600 })

export default async function SeasonPage() {
  const related = await articlesByViz()
  const games = (scoringClock as ScoringClock).games.length

  return (
    <div className="container-content py-10">
      <div style={{ maxWidth: '760px', margin: '0 auto' }}>
        <div className="flex items-center gap-3 pb-3 border-b border-border mb-6">
          <div style={{ width: '4px', height: '22px', background: 'var(--accent)', borderRadius: '1px' }} aria-hidden="true" />
          <h1 className="font-heading font-bold text-text-primary uppercase" style={{ fontSize: '13px', letterSpacing: '0.1em' }}>
            データで見るNBA {SEASON}シーズン
          </h1>
        </div>
        <p className="text-text-secondary" style={{ fontSize: '15px', lineHeight: 1.8 }}>
          今季のレギュラーシーズン全{games.toLocaleString('ja-JP')}試合の試合経過（1プレーずつの記録）を、編集部が自分たちで数え直した図です。
          ボックススコアには出てこない「試合の中身」を、4つの問いで見ます。図は毎日、前夜の試合を足して更新されます。
        </p>

        <nav className="mt-6 mb-10" aria-label="このページの目次">
          <ol className="grid gap-2" style={{ fontSize: '15px' }}>
            {SECTIONS.map((s, i) => (
              <li key={s.viz}>
                <a href={`#${s.viz}`} className="text-text-primary underline underline-offset-4">
                  {i + 1}. {s.question}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        {SECTIONS.map((s, i) => (
          <section key={s.viz} id={s.viz} className="mb-14" style={{ scrollMarginTop: '80px' }}>
            <h2 className="font-bold text-text-primary" style={{ fontSize: '21px', lineHeight: 1.5 }}>
              {i + 1}. {s.question}
            </h2>
            <p className="mt-2 text-text-primary" style={{ fontSize: '16px', lineHeight: 1.8 }}>
              {s.answer()}
            </p>
            <div className="mt-4">
              <VizBlock name={s.viz} />
            </div>
            {(related[s.viz] ?? []).length > 0 && (
              <div className="mt-3">
                <p className="text-text-secondary" style={{ fontSize: '13px' }}>
                  この図を使った記事
                </p>
                <ul className="mt-1 grid gap-1" style={{ fontSize: '15px' }}>
                  {related[s.viz].slice(0, 3).map((a) => (
                    <li key={a.slug}>
                      <Link href={`/articles/${a.slug}`} className="text-text-primary underline underline-offset-4">
                        {a.title}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        ))}

        <p className="text-text-secondary" style={{ fontSize: '13px', lineHeight: 1.8 }}>
          出典: ESPN（試合経過データ）。集計の方法は各図の下に記しています。
        </p>
      </div>
    </div>
  )
}
