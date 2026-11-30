/**
 * 📣 マーケ担当: 公開から日がたった記事を、もう一度告知する（1日1本まで）
 *
 * 1. 公開から14日以上たち、直近14日に告知していない、校閲を通った記事（リポジトリにある記事）を候補にする
 * 2. GA4 の直近28日のページビューが多い順に並べる（未設定なら、告知から日がたっている順）
 * 3. マーケ担当が「いま読む価値がある」1本を選ぶ（試合の速報など、時間がたって価値が落ちた記事は選ばない）
 * 4. 再告知の配信Issueを起票する。投稿は SNS 自動投稿が、新しい記事の告知のあと、枠が余ったときに行う
 * 手動実行で slug を指定すると、1〜3を飛ばしてその記事の再告知案を作る（直した記事をもう一度告知するときなど）
 */
import * as fs from 'fs'
import * as path from 'path'
import { createClient } from '@supabase/supabase-js'
import { MODEL, logUsageSummary } from '../auto-generate'
import { ARTICLES_DIR, LABELS, appendSummary, callJson, ghJson, loadPersona, readArticle } from './_lib'
import { fetchArticleStats } from './analytics'
import { REPROMOTE_MARK } from './post-insights'
import { promote } from './marketer'

const MIN_AGE_DAYS = 14
const COOLDOWN_DAYS = 14
const SHORTLIST = 8

type Row = {
  slug: string
  title: string
  excerpt: string | null
  content: string
  tags: string[] | null
  category: string
  published_at: string
}

const daysAgo = (iso: string) => (Date.now() - new Date(iso).getTime()) / 86_400_000

async function main() {
  // 再告知の配信待ちが残っていれば、今日は作らない（投稿枠が空くまで待つ）
  type Promo = { body: string; createdAt: string; state: string; labels: { name: string }[] }
  const promos = [LABELS.promo, LABELS.posted].flatMap((label) =>
    ghJson<Promo[]>(['issue', 'list', '--state', 'all', '--label', label, '--json', 'body,createdAt,state,labels', '--limit', '200']),
  )
  if (promos.some((p) => p.state === 'OPEN' && p.body.includes(REPROMOTE_MARK) && p.labels.some((l) => l.name === LABELS.promo))) {
    console.log('📣 再告知: 配信待ちの再告知があるため、今日は作りません')
    return
  }
  // 手動で記事を指定したとき: 選定を飛ばして、その記事の再告知案を作る（直した記事をもう一度告知するときなど）
  const forced = process.env.REPROMOTE_SLUG?.trim()
  if (forced) {
    const article = readArticle(path.join(ARTICLES_DIR, `${forced}.md`))
    if (!article) throw new Error(`${forced}: 記事ファイルがありません（校閲を通った記事だけを再告知できます）`)
    const reason = process.env.REPROMOTE_REASON?.trim() || '時間がたっても価値がある内容'
    const num = await promote(article, new Date().toISOString(), { repromote: true, reason })
    console.log(`📣 再告知（指定）: ${article.meta.title}（#${num}）`)
    appendSummary(`### 📣 再告知（指定）\n- #${num} ${article.meta.title}\n- 理由: ${reason}`)
    logUsageSummary()
    return
  }

  const recentlyPromoted = new Set(
    promos
      .filter((p) => daysAgo(p.createdAt) < COOLDOWN_DAYS)
      .map((p) => p.body.match(/\/articles\/([a-z0-9-]+)/)?.[1])
      .filter(Boolean),
  )
  const lastPromoted = new Map<string, number>()
  for (const p of promos) {
    const slug = p.body.match(/\/articles\/([a-z0-9-]+)/)?.[1]
    if (slug) lastPromoted.set(slug, Math.max(lastPromoted.get(slug) ?? 0, new Date(p.createdAt).getTime()))
  }

  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!)
  const { data, error } = await supabase
    .from('articles')
    .select('slug, title, excerpt, content, tags, category, published_at')
    .eq('published', true)
    .lt('published_at', new Date(Date.now() - MIN_AGE_DAYS * 86_400_000).toISOString())
    .order('published_at', { ascending: false })
    .limit(300)
  if (error) throw new Error(`記事の取得に失敗: ${error.message}`)
  // 校閲を通った記事（リポジトリにある記事）だけを再告知する。管理画面や旧パイプラインの記事は事実確認を経ていないため
  const reviewed = (r: Row) => fs.existsSync(path.join(ARTICLES_DIR, `${r.slug}.md`))
  const rows = ((data ?? []) as Row[]).filter((r) => !recentlyPromoted.has(r.slug) && reviewed(r))
  if (rows.length === 0) {
    console.log('📣 再告知: 候補になる記事がありません')
    return
  }

  // よく読まれている順（GA4 がなければ、最後に告知してから日がたっている順）
  const ga = await fetchArticleStats(28)
  const views = (r: Row) => ga?.views.get(`/articles/${r.slug}`) ?? 0
  const shortlist = [...rows]
    .sort((a, b) => (ga ? views(b) - views(a) : (lastPromoted.get(a.slug) ?? 0) - (lastPromoted.get(b.slug) ?? 0)))
    .slice(0, SHORTLIST)

  const { slug, reason } = await callJson<{ slug: string; reason: string }>({
    model: MODEL,
    system: loadPersona('marketer'),
    user: [
      `公開から${MIN_AGE_DAYS}日以上たった記事の中から、今日もう一度告知する記事を1本選んでほしい。`,
      '- 時間がたっても価値がある記事（データ分析、歴史、ルールの解説など）を選ぶ。昨夜の試合の速報や、その時点の順位に依存する記事は選ばない。',
      '- 直近28日のページビューが多い記事は、検索や口コミで読まれ続けている。迷ったら、こちらを優先する。',
      '- reason には「いま読む理由」を1文で書く（記事の内容から言えることだけ。記事にない出来事を作らない）。',
      '- 選ぶべき記事がなければ slug を空文字にする。',
      '',
      ...shortlist.map(
        (r) =>
          `- slug: ${r.slug} / 公開 ${r.published_at.slice(0, 10)} / カテゴリ ${r.category}` +
          (ga ? ` / 直近28日のPV ${views(r)}` : '') +
          `\n  ${r.title}\n  ${(r.excerpt ?? '').replace(/\s+/g, ' ')}`,
      ),
    ].join('\n'),
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['slug', 'reason'],
      properties: {
        slug: { type: 'string', enum: ['', ...shortlist.map((r) => r.slug)] },
        reason: { type: 'string' },
      },
    },
    effort: 'low',
    maxTokens: 4000,
  })
  const row = shortlist.find((r) => r.slug === slug)
  if (!row) {
    console.log(`📣 再告知: 今日は見送り（${reason}）`)
    appendSummary(`### 📣 再告知\n- 見送り: ${reason}`)
    return
  }

  const file = path.join(ARTICLES_DIR, `${row.slug}.md`)
  const article = readArticle(file)
  if (!article) throw new Error(`${row.slug}: 記事ファイルを読めません`)
  const num = await promote(article, new Date().toISOString(), { repromote: true, reason })
  console.log(`📣 再告知: ${row.title}（#${num}）— ${reason}`)
  appendSummary(`### 📣 再告知\n- #${num} ${row.title}${ga ? `（直近28日 ${views(row)}PV）` : ''}\n- 理由: ${reason}`)
  logUsageSummary()
}

main().catch((err) => {
  console.error('❌ 再告知:', err instanceof Error ? err.message : err)
  process.exit(1)
})
