/**
 * 🎯 目標の数字を毎日1行、Supabase の site_metrics に書く
 *
 * 週次点検などのルーティンは GitHub・GA4・Search Console に届かないが、Supabase のコネクタ（SQL）は読める。
 * そこで、目標5つとその材料をここで集め、Supabase に置く。読むのは SQL（postgres 権限）だけで、
 * 公開キー（anon）には書き込みしか許していない。
 *
 *   select measured_at, metrics from public.site_metrics order by measured_at desc limit 1;
 *
 * 目標（2026-12-27）
 *   1. 検索クリック（4週合計）            … gsc.d28.clicks
 *   2. ちゃんと読んだ訪問（GA4 エンゲージしたセッション、4週合計） … ga4.d28.engaged_sessions（日本だけは engaged_sessions_jp）
 *   3. 検索への登録率（直近60本）・孤立記事 … index.pass / index.inspected、links.orphans
 *   4. 公開本数（週）                       … publishing.last7
 *   5. SNS経由の訪問（4週合計）             … ga4.d28.social_sessions
 * 12/27 の改善4つの効果測定用に、順位・「対」系の検索語、/teams/ のページ、utm_campaign=game_flash も入れる。
 *
 * テーブル（Supabase。リポジトリに migrations はないので、作り方をここに残す）
 *   create table public.site_metrics (id bigint generated always as identity primary key,
 *     measured_at timestamptz not null default now(), source text not null default 'github-actions',
 *     run_url text, metrics jsonb not null);
 *   alter table public.site_metrics enable row level security;  -- anon は insert だけ
 *
 * DRY_RUN=1 なら書き込まずに表示する。どれかの取得に失敗しても、取れたものだけで1行書く（失敗は errors に残す）
 */
import { createClient } from '@supabase/supabase-js'
import { ServiceAccount, getAccessToken, googlePost } from './analytics'
import { SITE_URL, appendSummary } from './_lib'

const DRY_RUN = process.env.DRY_RUN === '1'
const INSPECT_LIMIT = Number(process.env.INSPECT_LIMIT) || 60
const DAY = 86_400_000

type GaRow = { dimensionValues?: { value: string }[]; metricValues: { value: string }[] }
type GaReport = { rows?: GaRow[] }
type GscRow = { keys?: string[]; clicks: number; impressions: number; ctr: number; position: number }
type GscResponse = { rows?: GscRow[] }

/** SNS 経由とみなす参照元（GA4 の Organic Social / Paid Social に入らないもの用） */
const SOCIAL_SOURCE = /(^|\.)(t\.co|x\.com|twitter\.com|bsky\.app|bluesky|threads\.net|threads|facebook\.com|instagram\.com|linkedin\.com|lnkd\.in|reddit\.com|buffer)$/i
/** 順位系の検索語（チームページ #577 の効果） */
const STANDINGS_QUERY = /順位|standings|ランキング|勝率/i
/** 選手どうし・チームどうしの比較の検索語（試合記事の選手成績表 #580 の効果） */
const VERSUS_QUERY = /\s対\s?|対戦|\bvs\.?\b|選手データ|スタッツ|成績/i

const errors: string[] = []
const fail = (where: string, err: unknown) => {
  const msg = `${where}: ${err instanceof Error ? err.message : String(err)}`
  errors.push(msg)
  console.warn(`⚠️ ${msg}`)
}

const num = (v: string | undefined) => Number(v ?? 0)

// ─── GA4 ─────────────────────────────────────────────────────────────
async function ga4(token: string, propertyId: string, days: number) {
  const url = `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`
  const dateRanges = [{ startDate: `${days}daysAgo`, endDate: 'yesterday' }]
  const metrics = [{ name: 'sessions' }, { name: 'engagedSessions' }]
  const [bySource, campaign] = await Promise.all([
    googlePost<GaReport>(url, token, {
      dateRanges,
      dimensions: [{ name: 'sessionDefaultChannelGroup' }, { name: 'sessionSource' }, { name: 'country' }],
      metrics,
      limit: 10000,
    }),
    googlePost<GaReport>(url, token, {
      dateRanges,
      dimensions: [{ name: 'sessionCampaignName' }],
      metrics,
      dimensionFilter: { filter: { fieldName: 'sessionCampaignName', stringFilter: { matchType: 'EXACT', value: 'game_flash' } } },
    }),
  ])
  let sessions = 0
  let engaged = 0
  let engagedJp = 0
  let social = 0
  let socialEngaged = 0
  const channels = new Map<string, { sessions: number; engaged: number }>()
  const socialSources = new Map<string, number>()
  for (const r of bySource.rows ?? []) {
    const [channel, source, country] = (r.dimensionValues ?? []).map((d) => d.value)
    const s = num(r.metricValues[0]?.value)
    const e = num(r.metricValues[1]?.value)
    sessions += s
    engaged += e
    if (country === 'Japan') engagedJp += e
    const c = channels.get(channel) ?? { sessions: 0, engaged: 0 }
    c.sessions += s
    c.engaged += e
    channels.set(channel, c)
    if (/social/i.test(channel) || SOCIAL_SOURCE.test(source)) {
      social += s
      socialEngaged += e
      socialSources.set(source, (socialSources.get(source) ?? 0) + s)
    }
  }
  const gf = campaign.rows?.[0]
  return {
    sessions,
    engaged_sessions: engaged,
    engaged_sessions_jp: engagedJp,
    social_sessions: social,
    social_engaged_sessions: socialEngaged,
    social_sources: Object.fromEntries([...socialSources].sort((a, b) => b[1] - a[1]).slice(0, 10)),
    channels: Object.fromEntries([...channels].sort((a, b) => b[1].sessions - a[1].sessions)),
    game_flash: { sessions: num(gf?.metricValues[0]?.value), engaged_sessions: num(gf?.metricValues[1]?.value) },
  }
}

// ─── Search Console ──────────────────────────────────────────────────
// データは2〜3日遅れて確定するため、3日前までの期間を見る（週次レポートと同じ）
const day = (offset: number) => new Date(Date.now() - offset * DAY).toISOString().slice(0, 10)

async function gsc(token: string, siteUrl: string, days: number) {
  const range = { startDate: day(days + 2), endDate: day(3) }
  const url = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`
  const [total, queries, pages] = await Promise.all([
    googlePost<GscResponse>(url, token, { ...range }),
    googlePost<GscResponse>(url, token, { ...range, dimensions: ['query'], rowLimit: 5000 }),
    googlePost<GscResponse>(url, token, { ...range, dimensions: ['page'], rowLimit: 5000 }),
  ])
  const sum = (rows: GscRow[]) => {
    const clicks = rows.reduce((a, r) => a + r.clicks, 0)
    const impressions = rows.reduce((a, r) => a + r.impressions, 0)
    return { clicks, impressions, ctr: impressions ? Number((clicks / impressions).toFixed(4)) : 0 }
  }
  const q = queries.rows ?? []
  const p = (pages.rows ?? []).map((r) => ({ ...r, path: new URL(r.keys![0]).pathname }))
  const t = total.rows?.[0]
  return {
    period: `${range.startDate}〜${range.endDate}`,
    clicks: t?.clicks ?? 0,
    impressions: t?.impressions ?? 0,
    ctr: Number((t?.ctr ?? 0).toFixed(4)),
    position: Number((t?.position ?? 0).toFixed(1)),
    // 検索語の内訳は Search Console が匿名化した語を省くので、合計より小さくなる
    standings_queries: sum(q.filter((r) => STANDINGS_QUERY.test(r.keys![0]))),
    versus_queries: sum(q.filter((r) => VERSUS_QUERY.test(r.keys![0]))),
    team_pages: sum(p.filter((r) => r.path.startsWith('/teams'))),
    article_pages: sum(p.filter((r) => r.path.startsWith('/articles/'))),
  }
}

// ─── 検索への登録（URL 検査） ──────────────────────────────────────────
async function inspect(token: string, siteUrl: string, slugs: string[]) {
  let pass = 0
  const notIndexed: { slug: string; coverage: string }[] = []
  let inspected = 0
  for (const slug of slugs) {
    const res = await fetch('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ inspectionUrl: `${SITE_URL}/articles/${slug}`, siteUrl, languageCode: 'ja' }),
    })
    if (!res.ok) {
      fail(`URL検査 ${slug}`, `${res.status}`)
      if (res.status === 403 || res.status === 429) break
      continue
    }
    const j = (await res.json()) as { inspectionResult?: { indexStatusResult?: { verdict?: string; coverageState?: string } } }
    const r = j.inspectionResult?.indexStatusResult ?? {}
    inspected++
    if (r.verdict === 'PASS') pass++
    else notIndexed.push({ slug, coverage: r.coverageState ?? r.verdict ?? '' })
    await new Promise((ok) => setTimeout(ok, 300))
  }
  return { inspected, pass, rate: inspected ? Number((pass / inspected).toFixed(3)) : null, not_indexed: notIndexed.slice(0, 20) }
}

// ─── サイトマップ ──────────────────────────────────────────────────────
async function sitemap() {
  const res = await fetch(`${SITE_URL}/sitemap.xml`)
  if (!res.ok) throw new Error(`sitemap.xml ${res.status}`)
  const xml = await res.text()
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
  const lastmods = [...xml.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map((m) => m[1]).sort()
  return {
    urls: locs.length,
    articles: locs.filter((u) => new URL(u).pathname.startsWith('/articles/')).length,
    latest_lastmod: lastmods.at(-1) ?? null,
    article_slugs: locs.filter((u) => new URL(u).pathname.startsWith('/articles/')).map((u) => new URL(u).pathname.slice('/articles/'.length)),
  }
}

async function main() {
  const now = new Date()
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!)
  const metrics: Record<string, unknown> = {
    version: 1,
    measured_at: now.toISOString(),
    goals: {
      search_clicks_28d: '18 → 1月末50 → 3月末150',
      engaged_sessions_28d: '約80 → 150 → 300',
      index_rate: '88% → 95%以上',
      orphans: '45 → 5以下',
      published_per_week: '14 → 21',
      social_sessions_28d: '約6 → 30',
    },
  }

  // ── 公開本数・孤立記事（Supabase の公開中の記事）──
  let published: { slug: string; content: string; published_at: string }[] = []
  try {
    const { data, error } = await supabase
      .from('articles')
      .select('slug, content, published_at')
      .eq('published', true)
      .lte('published_at', now.toISOString())
      .order('published_at', { ascending: false })
    if (error) throw new Error(error.message)
    published = data ?? []
    const since = (days: number) => now.getTime() - days * DAY
    const between = (from: number, to: number) =>
      published.filter((a) => new Date(a.published_at).getTime() >= from && new Date(a.published_at).getTime() < to).length
    metrics.publishing = {
      total: published.length,
      last7: between(since(7), now.getTime() + 1),
      prev7: between(since(14), since(7)),
      last28: between(since(28), now.getTime() + 1),
    }
    // 孤立記事: ほかの公開記事の本文から /articles/<slug> へのリンクが1本もない記事（構造点検 seo-product.ts と同じ数え方）
    const slugs = new Set(published.map((a) => a.slug))
    const inbound = new Map<string, number>([...slugs].map((s) => [s, 0]))
    let links = 0
    for (const a of published) {
      for (const m of (a.content ?? '').matchAll(/\]\(\/articles\/([a-z0-9-]+)\)/g)) {
        if (m[1] === a.slug || !slugs.has(m[1])) continue
        links++
        inbound.set(m[1], (inbound.get(m[1]) ?? 0) + 1)
      }
    }
    metrics.links = { articles: published.length, links, orphans: [...inbound.values()].filter((n) => n === 0).length }
  } catch (err) {
    fail('Supabase（記事）', err)
  }

  // ── サイトマップ ──
  try {
    const sm = await sitemap()
    const live = new Set(published.map((a) => a.slug))
    metrics.sitemap = {
      urls: sm.urls,
      articles: sm.articles,
      latest_lastmod: sm.latest_lastmod,
      missing_published: published.length ? [...live].filter((s) => !sm.article_slugs.includes(s)).length : null,
      extra_not_published: published.length ? sm.article_slugs.filter((s) => !live.has(s)).length : null,
    }
  } catch (err) {
    fail('サイトマップ', err)
  }

  // ── GA4・Search Console・URL 検査 ──
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON
  if (!raw) {
    errors.push('GOOGLE_SERVICE_ACCOUNT_JSON が未設定（GA4・Search Console は取れない）')
  } else {
    const siteUrl = process.env.GSC_SITE_URL || `${SITE_URL}/`
    try {
      const token = await getAccessToken(JSON.parse(raw) as ServiceAccount)
      const propertyId = process.env.GA4_PROPERTY_ID
      if (propertyId) {
        try {
          const [d7, d28] = await Promise.all([ga4(token, propertyId, 7), ga4(token, propertyId, 28)])
          metrics.ga4 = { period_note: 'N日前〜昨日', d7, d28 }
        } catch (err) {
          fail('GA4', err)
        }
      } else {
        errors.push('GA4_PROPERTY_ID が未設定')
      }
      try {
        const [d7, d28] = await Promise.all([gsc(token, siteUrl, 7), gsc(token, siteUrl, 28)])
        metrics.gsc = { d7, d28 }
      } catch (err) {
        fail('Search Console', err)
      }
      // 登録率: 公開から3日以上たった新しい記事60本（公開直後は未登録が普通なので除く）
      try {
        const targets = published.filter((a) => now.getTime() - new Date(a.published_at).getTime() >= 3 * DAY).slice(0, INSPECT_LIMIT)
        const inspectToken = await getAccessToken(JSON.parse(raw) as ServiceAccount, 'https://www.googleapis.com/auth/webmasters.readonly')
        metrics.index = { scope: `公開から3日以上たった新しい記事${targets.length}本`, ...(await inspect(inspectToken, siteUrl, targets.map((a) => a.slug))) }
      } catch (err) {
        fail('URL検査', err)
      }
    } catch (err) {
      fail('Google の認証', err)
    }
  }

  metrics.errors = errors
  const runUrl = process.env.GITHUB_RUN_ID
    ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : null

  const json = JSON.stringify(metrics, null, 2)
  console.log(json)
  appendSummary(['### 🎯 目標の数字', '```json', json, '```'].join('\n'))

  if (DRY_RUN) return
  const { error } = await supabase.from('site_metrics').insert({ source: 'github-actions', run_url: runUrl, metrics })
  if (error) {
    console.error(`❌ site_metrics への書き込みに失敗: ${error.message}`)
    process.exit(1)
  }
  console.log('✅ site_metrics に1行書いた')
}

main().catch((err) => {
  console.error('❌ 目標の数字:', err instanceof Error ? err.message : err)
  process.exit(1)
})
