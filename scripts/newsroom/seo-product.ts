/**
 * 🏗 SEOプロダクト担当（月1回）: サイトの構造を点検し、改善提案の Issue を出す
 *
 * 点検すること:
 *   1. インデックスの状況: サイトマップの記事のうち最大60本を Search Console の URL 検査で確かめる
 *   2. 内部リンクの網: 記事どうしのリンク（content/articles）から、どこからもリンクされていない記事を数える
 *   3. 表示速度: PageSpeed Insights（スマホ）でトップ・記事・データページを測る
 * 提案はサイトのコードを変えるので、自動では反映しない（社長が選んだ提案だけ実装する）
 * DRY_RUN=1 なら Issue を作らずに表示する
 */
import * as fs from 'fs'
import * as path from 'path'
import { MODEL, logUsageSummary } from '../auto-generate'
import { ARTICLES_DIR, LABELS, SITE_URL, appendSummary, callJson, createIssue, ensureLabels, gh, ghJson, loadPersona, readArticle, todayJST } from './_lib'
import { ServiceAccount, WebVitalsSummary, fetchWebVitals, getAccessToken } from './analytics'

const INSPECT_LIMIT = Number(process.env.INSPECT_LIMIT) || 60

async function sitemapUrls(): Promise<string[]> {
  const res = await fetch(`${SITE_URL}/sitemap.xml`)
  if (!res.ok) throw new Error(`sitemap.xml ${res.status}`)
  return [...(await res.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
}

/** Search Console の URL 検査（インデックス登録の状況） */
type Inspected = { url: string; verdict: string; coverage: string; lastCrawl: string; googleCanonical?: string; userCanonical?: string }

async function inspect(urls: string[]): Promise<Inspected[]> {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON
  if (!raw) return []
  const token = await getAccessToken(JSON.parse(raw) as ServiceAccount, 'https://www.googleapis.com/auth/webmasters.readonly')
  const siteUrl = process.env.GSC_SITE_URL || `${SITE_URL}/`
  const out: Inspected[] = []
  for (const url of urls) {
    const res = await fetch('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ inspectionUrl: url, siteUrl, languageCode: 'ja' }),
    })
    if (!res.ok) {
      out.push({ url, verdict: 'ERROR', coverage: `${res.status} ${(await res.text()).slice(0, 120)}`, lastCrawl: '' })
      if (res.status === 403 || res.status === 429) break
      continue
    }
    const j = (await res.json()) as {
      inspectionResult?: { indexStatusResult?: { verdict?: string; coverageState?: string; lastCrawlTime?: string; googleCanonical?: string; userCanonical?: string } }
    }
    const r = j.inspectionResult?.indexStatusResult ?? {}
    out.push({
      url,
      verdict: r.verdict ?? '',
      coverage: r.coverageState ?? '',
      lastCrawl: (r.lastCrawlTime ?? '').slice(0, 10),
      googleCanonical: r.googleCanonical,
      userCanonical: r.userCanonical,
    })
    await new Promise((r) => setTimeout(r, 300))
  }
  return out
}

/** 記事どうしの内部リンク（content/articles の本文の /articles/<slug> へのリンク） */
function linkGraph() {
  const files = fs.existsSync(ARTICLES_DIR) ? fs.readdirSync(ARTICLES_DIR).filter((f) => f.endsWith('.md')) : []
  const articles = files.map((f) => readArticle(path.join(ARTICLES_DIR, f))).filter((a) => !!a)
  const inbound = new Map<string, number>(articles.map((a) => [a!.meta.slug, 0]))
  let links = 0
  for (const a of articles) {
    for (const m of a!.body.matchAll(/\]\(\/articles\/([a-z0-9-]+)\)/g)) {
      if (m[1] === a!.meta.slug) continue
      links++
      inbound.set(m[1], (inbound.get(m[1]) ?? 0) + 1)
    }
  }
  const orphans = articles.filter((a) => (inbound.get(a!.meta.slug) ?? 0) === 0).map((a) => ({ slug: a!.meta.slug, title: a!.meta.title, category: a!.meta.category, tags: a!.meta.tags }))
  const top = [...inbound.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
  return { articles: articles.length, links, orphans, top }
}

/** PageSpeed Insights（スマホ）の主要な数字 */
async function pagespeed(url: string): Promise<string> {
  try {
    const key = process.env.PAGESPEED_API_KEY ? `&key=${process.env.PAGESPEED_API_KEY}` : ''
    const res = await fetch(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(url)}&strategy=mobile&category=performance${key}`)
    if (!res.ok) return `${url}: 測定できず（${res.status}）`
    type Field = { metrics?: Record<string, { percentile?: number; category?: string }>; overall_category?: string }
    const j = (await res.json()) as {
      loadingExperience?: Field
      originLoadingExperience?: Field
      lighthouseResult?: {
        categories?: { performance?: { score?: number } }
        audits?: Record<string, { displayValue?: string; title?: string; score?: number | null; details?: { items?: { items?: Record<string, unknown>[] }[] } }>
      }
    }
    const lh = j.lighthouseResult
    const a = lh?.audits ?? {}
    const v = (k: string) => a[k]?.displayValue ?? '-'
    const worst = Object.entries(a)
      .filter(([, x]) => typeof x.score === 'number' && x.score < 0.5 && x.displayValue)
      .slice(0, 4)
      .map(([, x]) => `${x.title}（${x.displayValue}）`)
    // LCP の対象になった要素と、その内訳（どこで時間がかかったか）。速度の原因を探すため
    const bd = (a['lcp-breakdown-insight']?.details?.items ?? []) as { items?: Record<string, unknown>[]; type?: string; nodeLabel?: string; snippet?: string }[]
    const parts = (bd.find((x) => x.type === 'table')?.items ?? []).map((x) => `${x.label} ${Math.round(Number(x.duration))}ms`).join('、')
    const node = bd.find((x) => x.type === 'node')
    const lazy = (node?.snippet ?? '').includes('loading="lazy"')
    const lcpInfo = node ? ` / LCPの要素: ${(node.snippet ?? '').match(/^<\w+/)?.[0] ?? ''}>「${(node.nodeLabel ?? '').slice(0, 40)}」${lazy ? '（遅延読み込み）' : ''}${parts ? `（${parts}）` : ''}` : ''
    // 実際の読者の数字（Chrome の利用統計・過去28日の75パーセンタイル）。Google の順位に効くのはこちら。読者が少ないと出ない
    const field = (f: Field | undefined, label: string) => {
      const m = f?.metrics
      if (!m?.LARGEST_CONTENTFUL_PAINT_MS) return ''
      const lcp = m.LARGEST_CONTENTFUL_PAINT_MS
      const inp = m.INTERACTION_TO_NEXT_PAINT
      const cls = m.CUMULATIVE_LAYOUT_SHIFT_SCORE
      return `${label}: LCP ${((lcp.percentile ?? 0) / 1000).toFixed(1)}秒（${lcp.category}）${inp ? ` / INP ${inp.percentile}ms（${inp.category}）` : ''}${cls ? ` / CLS ${((cls.percentile ?? 0) / 100).toFixed(2)}（${cls.category}）` : ''}`
    }
    const real = [field(j.loadingExperience, 'このページ'), field(j.originLoadingExperience, 'サイト全体')].filter(Boolean).join('、')
    const realInfo = ` / 実際の読者: ${real || 'データなし（読者が少ない）'}`
    return `${url}: スコア ${Math.round((lh?.categories?.performance?.score ?? 0) * 100)} / LCP ${v('largest-contentful-paint')} / TBT ${v('total-blocking-time')} / FCP ${v('first-contentful-paint')} / CLS ${v('cumulative-layout-shift')} / 転送量 ${v('total-byte-weight')}${realInfo}${lcpInfo}${worst.length ? ` / 改善点: ${worst.join('、')}` : ''}`
  } catch (err) {
    return `${url}: 測定できず（${err instanceof Error ? err.message : err}）`
  }
}

/** 読者の実際の表示速度（GA4 に送っている cwv_* イベント）を1行にする */
function webVitalsLine(v: WebVitalsSummary | null): string {
  if (!v) return '読者の実際の表示速度（GA4・過去28日）: 取得できず'
  if (v.every((x) => x.n === 0)) return '読者の実際の表示速度（GA4・過去28日）: まだデータなし'
  const unit = (m: string, avg: number) => (m === 'CLS' ? (avg / 1000).toFixed(2) : m === 'LCP' ? `${(avg / 1000).toFixed(1)}秒` : `${Math.round(avg)}ms`)
  return `読者の実際の表示速度（GA4・過去28日）: ${v
    .filter((x) => x.n > 0)
    .map((x) => `${x.metric} 良好 ${Math.round((x.good / x.n) * 100)}%・要改善 ${Math.round((x.ni / x.n) * 100)}%・不良 ${Math.round((x.poor / x.n) * 100)}%（${x.n}回、平均 ${unit(x.metric, x.avg)}）`)
    .join(' / ')}。Google の基準では、LCP の「良好」が75%以上なら合格`
}

/** 別アドレス（vercel.app）から本来のアドレスへ、恒久的に移しているか（Google が vercel.app を正規に選ばないように） */
async function checkAliasRedirect(): Promise<string> {
  const alias = process.env.VERCEL_ALIAS_URL || 'https://nba-analytics-blog.vercel.app'
  try {
    const res = await fetch(`${alias}/articles/test-redirect?x=1`, { redirect: 'manual' })
    const loc = res.headers.get('location') ?? ''
    const ok = (res.status === 301 || res.status === 308) && loc.startsWith(SITE_URL)
    return `${alias} → ${res.status} ${loc || '（移動先なし）'}${ok ? '（正しく恒久的に移している）' : '（要確認: 恒久的な移動になっていない）'}`
  } catch (err) {
    return `${alias} の確認に失敗（${err instanceof Error ? err.message : err}）`
  }
}

async function main() {
  const urls = await sitemapUrls()
  const articleUrls = urls.filter((u) => u.includes('/articles/'))
  // SPEED_ONLY=1: 表示速度だけ測って表示する（URL 検査・提案・Issue はしない）
  if (process.env.SPEED_ONLY === '1') {
    await (await import('./_revenue-probe')).probe()
    return
    for (const u of [SITE_URL, articleUrls[0], `${SITE_URL}/season`, `${SITE_URL}/nba`].filter(Boolean)) {
      const line = await pagespeed(u!)
      console.log(`⚡ ${line}`)
      appendSummary(`- ${line}`)
    }
    const line = webVitalsLine(await fetchWebVitals(28))
    console.log(`👥 ${line}`)
    appendSummary(`- ${line}`)
    return
  }
  console.log(`🏗 SEOプロダクト担当: サイトマップ ${urls.length} URL（記事 ${articleUrls.length}）`)

  const inspected = await inspect(articleUrls.slice(0, INSPECT_LIMIT))
  const byCoverage = new Map<string, number>()
  for (const r of inspected) byCoverage.set(r.coverage || r.verdict, (byCoverage.get(r.coverage || r.verdict) ?? 0) + 1)
  const notIndexed = inspected.filter((r) => r.verdict !== 'PASS')

  const alias = await checkAliasRedirect()
  console.log(`別アドレスの移動: ${alias}`)
  const graph = linkGraph()
  const sampleArticle = articleUrls[0]
  const speed = await Promise.all([SITE_URL, sampleArticle, `${SITE_URL}/season`].filter(Boolean).map((u) => pagespeed(u!)))
  const vitals = webVitalsLine(await fetchWebVitals(28))

  const facts = [
    `## サイトマップ\n- URL ${urls.length}（記事 ${articleUrls.length}、そのほか ${urls.length - articleUrls.length}）`,
    `## インデックスの状況（新しい記事から ${inspected.length} 本を URL 検査）`,
    ...[...byCoverage.entries()].map(([k, n]) => `- ${k}: ${n}本`),
    ...notIndexed
      .filter((r) => !/重複|duplicate/i.test(r.coverage))
      .slice(0, 15)
      .map((r) => `  - 未登録: ${r.url}（${r.coverage}${r.lastCrawl ? `、最終クロール ${r.lastCrawl}` : '、クロール記録なし'}）`),
    // 重複扱い: Google がどのページを正規（本物）として選んだか
    ...notIndexed
      .filter((r) => /重複|duplicate/i.test(r.coverage))
      .map((r) => `  - 重複扱い: ${r.url} → Google が選んだ正規ページ ${r.googleCanonical ?? '不明'}（このページが指定した正規ページ ${r.userCanonical ?? 'なし'}）`),
    inspected.length === 0 ? '- （Search Console に接続できず、点検していない）' : '',
    `## 別アドレス（vercel.app）からの移動\n- ${alias}`,
    `## 記事どうしの内部リンク（リポジトリの記事 ${graph.articles} 本）`,
    `- 本文中の記事へのリンク ${graph.links} 本（1記事あたり ${(graph.links / Math.max(1, graph.articles)).toFixed(1)} 本）`,
    `- どの記事からもリンクされていない記事 ${graph.orphans.length} 本（カテゴリ・タグの一覧ページからは見つけられる）`,
    ...graph.orphans.slice(0, 20).map((o) => `  - ${o.slug}（${o.category}／${o.tags.slice(0, 3).join('・')}）`),
    `- いちばんリンクされている記事: ${graph.top.map(([s, n]) => `${s}（${n}）`).join(' / ')}`,
    `## 表示速度（PageSpeed Insights・スマホ）`,
    ...speed.map((s) => `- ${s}`),
    `- ${vitals}`,
    `- 注: PageSpeed のスコアは測るたびに30点ほどぶれる推定値。判断は読者の実際の数字（GA4・Chrome の利用統計）を優先する。2026-12 に「本文だけ端末のフォントにする」案を保留した（読者の LCP の良好が75%未満なら実施）`,
    `## 構造化データ・メタ情報（実装済み）`,
    '- 記事: NewsArticle（画像は図のサムネイル）、パンくず（トップ › カテゴリ › 記事）、見出しの id と目次（見出し3つ以上）、max-image-preview: large、サイトマップの更新日時',
    '- 正規URL（実装済み）: 記事・チーム・選手のページは、自分自身の https://sports-academia.com/... を rel=canonical で出している。vercel.app など別アドレスへのアクセスは 308 で sports-academia.com に移す（上の「別アドレスからの移動」で毎月確かめている）。Google が別アドレスを正規に選んでいるのは、移す前にクロールした記録が残っているため。直すのは Search Console の「修正を検証」で、コードの変更は要らない',
    '- 記事ページの内部リンク（実装済み）: 本文の下の関連記事4本は、共通のタグ（1つ3点）と同じカテゴリ（1点）の点数が高い順（同点なら新しい順）。サイドバーは新着5本',
    '- 本文中の関連記事へのリンク（実装済み）: 入稿時にリンク担当が0〜2本入れる。過去の孤立した記事には、手動の「孤立した記事へのリンク」ワークフローで、関連の強い記事の本文から1本ずつ入れている',
    '- そのほか実装済み: タグの一覧ページは noindex, follow / robots.txt は記事のタイトル画像（/api/og）を許可 / 新しい記事の告知を投稿したら Search Console にサイトマップを送り直す / トップに WebSite 構造化データ（サイト名 SPORTS ACADEMIA）/ 同じ問いの記事は1本に統合し、残りは 308 で移す / NBA の入口（/nba）と NFL の一覧（/category/nfl）',
    '- 上の「実装済み」の機能を、新しい提案として出さない。効き目が足りないと考えるなら、何を変えるべきかを具体的に書く',
  ]
    .filter(Boolean)
    .join('\n')
  console.log(facts)

  const { proposals, summary } = await callJson<{ summary: string; proposals: { title: string; what: string; why: string; size: '小' | '中' | '大'; priority: '高' | '中' | '低' }[] }>({
    model: MODEL,
    system: loadPersona('seo-product'),
    user: `次の点検結果から、サイト構造の改善提案を出してほしい。summary には今月の状態を2〜3文で。\n\n${facts}`,
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['summary', 'proposals'],
      properties: {
        summary: { type: 'string' },
        proposals: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['title', 'what', 'why', 'size', 'priority'],
            properties: {
              title: { type: 'string' },
              what: { type: 'string' },
              why: { type: 'string' },
              size: { type: 'string', enum: ['小', '中', '大'] },
              priority: { type: 'string', enum: ['高', '中', '低'] },
            },
          },
        },
      },
    },
    effort: 'medium',
    maxTokens: 8000,
  })

  const order = { 高: 0, 中: 1, 低: 2 }
  const body = [
    '> 🏗 SEOプロダクト担当の月次点検です。サイトの構造（インデックス・内部リンク・表示速度・構造化データ）を見て、改善を提案します。',
    '> 提案はサイトのコードを変えるので、自動では反映しません。**実装してほしい提案の番号を、`@claude` をつけてコメントしてください**（例:「@claude 提案1と3を実装して」）。',
    '',
    `## 今月の状態\n${summary}`,
    '',
    '## 提案',
    ...proposals
      .sort((a, b) => order[a.priority] - order[b.priority])
      .flatMap((p, i) => [`### ${i + 1}. ${p.title}（優先度: ${p.priority} / 作業: ${p.size}）`, `- **何をするか**: ${p.what}`, `- **なぜ**: ${p.why}`, '']),
    '<details><summary>点検の結果（数字）</summary>',
    '',
    facts,
    '',
    '</details>',
  ].join('\n')

  if (process.env.DRY_RUN === '1') {
    console.log(`\n=== [SEO] サイト構造の点検 ${todayJST()}\n${body}`)
  } else {
    ensureLabels()
    const title = `[SEO] サイト構造の点検 ${todayJST().slice(0, 7)}`
    // 同じ月の点検が開いたまま残っていれば、新しい点検に置き換えて閉じる（同じ内容の Issue が並ばないように）
    const old = ghJson<{ number: number; title: string }[]>([
      'issue', 'list', '--state', 'open', '--label', LABELS.seo, '--json', 'number,title', '--limit', '50',
    ]).filter((i) => i.title.startsWith('[SEO] サイト構造の点検'))
    const num = createIssue(title, body, [LABELS.seo])
    for (const o of old) {
      gh(['issue', 'close', String(o.number), '--comment', `新しい点検 #${num} に置き換えました（未対応の提案は #${num} に引き継がれています）。`])
    }
    console.log(`🏗 Issue #${num}${old.length ? `（古い点検 ${old.map((o) => `#${o.number}`).join(', ')} を閉じた）` : ''}`)
    appendSummary(`### 🏗 SEOプロダクト担当\n- #${num}（提案 ${proposals.length}件）`)
  }
  logUsageSummary()
}

main().catch((err) => {
  console.error('❌ SEOプロダクト担当:', err instanceof Error ? err.message : err)
  process.exit(1)
})
