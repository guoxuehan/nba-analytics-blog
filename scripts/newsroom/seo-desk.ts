/**
 * 🔎 SEO担当（週1回）: Search Console の「記事 × 検索語」から、検索で読まれるための手を打つ
 *
 * ① タイトル・説明文の改善: 10位以内に表示されるのにクリック率が低い記事（週3本まで）
 *    → タイトルと抜粋だけを変えるPRを作り、校閲デスクに回す（数字は足さない、slug は変えない）
 * ② あと一歩の記事の改稿: 11〜20位の記事（週1本まで）
 *    → 検索した人が知りたいことに、取材メモの範囲で正面から答える形に改稿するPR
 * ③ 記事がない検索語: 表示はあるのに合う記事がない検索語（週2本まで）→ 企画候補のIssue（翌朝の編集長が審査）
 * ④ 効果の確認: 2週間以上前に変えた記事の、変更前と直近2週間の順位・クリック率を比べる
 * 結果は「[SEO] 週次レポート」の Issue にまとめる。
 *
 * DRY_RUN=1 なら、PR・Issue を作らずに表示だけする
 */
import * as fs from 'fs'
import * as path from 'path'
import { MODEL, logUsageSummary } from '../auto-generate'
import {
  ARTICLES_DIR,
  ArticleFile,
  LABELS,
  NOTES_DIR,
  appendSummary,
  callJson,
  closeOlderIssues,
  createIssue,
  dispatchWorkflow,
  ensureLabels,
  gh,
  ghJson,
  git,
  loadPersona,
  readArticle,
  serializeArticle,
  todayJST,
  withBodyFile,
} from './_lib'
import { SearchRow, fetchSearchRows } from './analytics'
import { rewrite } from './rewrite'

const DRY_RUN = process.env.DRY_RUN === '1'
const MIN_IMPRESSIONS = parseInt(process.env.SEO_MIN_IMPRESSIONS || '10', 10)
const MAX_TITLE_CHANGES = 3
const MAX_REWRITES = 1
const MAX_PITCHES = 2
const COOLDOWN_DAYS = 28
const BASELINE = /<!-- seo:baseline (\{.*?\}) -->/

type PageStats = {
  path: string
  slug: string | null
  impressions: number
  clicks: number
  ctr: number
  position: number
  queries: SearchRow[]
}

type Baseline = { slug: string; kind: 'title' | 'rewrite'; date: string; impressions: number; clicks: number; ctr: number; position: number }

/** 順位ごとの「ふつうの」クリック率の目安（これの半分未満なら、タイトル・説明文に改善の余地がある） */
function expectedCtr(position: number): number {
  if (position <= 1.5) return 0.28
  if (position <= 2.5) return 0.16
  if (position <= 3.5) return 0.11
  if (position <= 5.5) return 0.07
  if (position <= 7.5) return 0.045
  return 0.03
}

function aggregate(rows: SearchRow[]): PageStats[] {
  const byPage = new Map<string, SearchRow[]>()
  for (const r of rows) byPage.set(r.page, [...(byPage.get(r.page) ?? []), r])
  return [...byPage.entries()].map(([p, qs]) => {
    const impressions = qs.reduce((a, q) => a + q.impressions, 0)
    const clicks = qs.reduce((a, q) => a + q.clicks, 0)
    return {
      path: p,
      slug: p.match(/^\/articles\/([a-z0-9-]+)$/)?.[1] ?? null,
      impressions,
      clicks,
      ctr: impressions ? clicks / impressions : 0,
      position: impressions ? qs.reduce((a, q) => a + q.position * q.impressions, 0) / impressions : 0,
      queries: [...qs].sort((a, b) => b.impressions - a.impressions),
    }
  })
}

const pct = (v: number) => `${(v * 100).toFixed(1)}%`
const pos = (v: number) => v.toFixed(1)
const queryLines = (p: PageStats, n = 8) =>
  p.queries
    .slice(0, n)
    .map((q) => `- 「${q.query}」 表示${q.impressions} / クリック${q.clicks} / ${pos(q.position)}位`)
    .join('\n')

function loadArticle(slug: string): ArticleFile | null {
  const file = path.join(ARTICLES_DIR, `${slug}.md`)
  return fs.existsSync(file) ? readArticle(file) : null
}

/** 記事にない数字を使っていないか（タイトル・説明文の検査） */
function numbersInArticle(text: string, article: ArticleFile): boolean {
  const source = `${article.meta.title} ${article.meta.excerpt} ${article.body}`.replace(/,/g, '')
  return (text.replace(/,/g, '').match(/\d+(?:\.\d+)?/g) ?? []).every((n) => source.includes(n))
}

/** 記事の変更を、ブランチ → PR → 校閲デスク に回す。PR 番号を返す */
function openPr(slug: string, branchSuffix: string, title: string, body: string, files: string[]): string {
  const branch = `seo/${slug}-${branchSuffix}`
  git(['checkout', '-b', branch])
  git(['add', ...files])
  git(['commit', '-m', title])
  git(['push', '-u', 'origin', branch])
  const url = withBodyFile(body, (file) =>
    gh(['pr', 'create', '--head', branch, '--title', title, '--body-file', file, '--label', LABELS.seo]),
  )
  git(['checkout', 'master'])
  const num = url.split('/').pop()!
  dispatchWorkflow('newsroom-review.yml', { pr: num })
  return url
}

async function main() {
  const search = await fetchSearchRows(28)
  if (!search) {
    console.log('🔎 SEO: Search Console の認証情報がないか、取得に失敗したため、スキップします')
    return
  }
  if (!DRY_RUN) ensureLabels()
  const pages = aggregate(search.rows)
  const report: string[] = [
    `> 🔎 SEO担当の週次レポートです（Search Console ${search.period}、記事 × 検索語）。`,
    '',
    `- 検索の表示 ${pages.reduce((a, p) => a + p.impressions, 0).toLocaleString()}回 / クリック ${pages.reduce((a, p) => a + p.clicks, 0).toLocaleString()}回 / 表示のあったページ ${pages.length}`,
    `- 対象にする目安: 期間中の表示 ${MIN_IMPRESSIONS}回以上`,
  ]

  // 直近に手を入れた記事は、効果が出るまで触らない
  type SeoPr = { number: number; title: string; body: string; state: string; mergedAt: string | null; createdAt: string; url: string }
  const seoPrs = ghJson<SeoPr[]>([
    'pr', 'list', '--state', 'all', '--label', LABELS.seo, '--json', 'number,title,body,state,mergedAt,createdAt,url', '--limit', '100',
  ])
  const baselineOf = (pr: SeoPr): Baseline | null => {
    const m = pr.body.match(BASELINE)
    return m ? (JSON.parse(m[1]) as Baseline) : null
  }
  const touched = new Set(
    seoPrs
      .filter((pr) => pr.state === 'OPEN' || (Date.now() - new Date(pr.createdAt).getTime()) / 86_400_000 < COOLDOWN_DAYS)
      .map((pr) => baselineOf(pr)?.slug)
      .filter(Boolean),
  )
  const editable = (p: PageStats): p is PageStats & { slug: string } => !!p.slug && !touched.has(p.slug) && !!loadArticle(p.slug)
  const stamp = todayJST().replace(/-/g, '')
  const baselineMark = (p: PageStats, kind: Baseline['kind']) =>
    `<!-- seo:baseline ${JSON.stringify({
      slug: p.slug ?? "", kind, date: todayJST(), impressions: p.impressions, clicks: p.clicks,
      ctr: Number(p.ctr.toFixed(4)), position: Number(p.position.toFixed(2)),
    } satisfies Baseline)} -->`

  // ─── ① タイトル・説明文 ───
  const lowCtr = pages
    .filter((p) => editable(p) && p.impressions >= MIN_IMPRESSIONS && p.position <= 10 && p.ctr < expectedCtr(p.position) / 2)
    .sort((a, b) => b.impressions * (expectedCtr(b.position) - b.ctr) - a.impressions * (expectedCtr(a.position) - a.ctr))
  report.push('', '## ① タイトル・説明文の改善（10位以内なのにクリックされない記事）')
  let titleChanges = 0
  for (const p of lowCtr) {
    if (titleChanges >= MAX_TITLE_CHANGES) break
    const article = loadArticle(p.slug!)!
    const out = await callJson<{ change: boolean; title: string; excerpt: string; reason: string }>({
      model: MODEL,
      system: loadPersona('seo'),
      user: [
        `この記事は検索で平均${pos(p.position)}位に表示されているが、クリック率は${pct(p.ctr)}（この順位の目安は${pct(expectedCtr(p.position))}）。`,
        'タイトルと説明文（抜粋）の改善案を出してほしい。今のままでよければ change を false にする。',
        '', '## 検索語（表示回数の多い順）', queryLines(p),
        '', '## 今のタイトル', article.meta.title, '', '## 今の抜粋', article.meta.excerpt,
        '', '## 本文', article.body.slice(0, 6000),
      ].join('\n'),
      schema: {
        type: 'object', additionalProperties: false, required: ['change', 'title', 'excerpt', 'reason'],
        properties: {
          change: { type: 'boolean' },
          title: { type: 'string', description: '新しいタイトル（30〜40字）' },
          excerpt: { type: 'string', description: '新しい抜粋（100〜150字）' },
          reason: { type: 'string', description: '何をどう変えたか、どの検索語に応えるためか（1〜2文）' },
        },
      },
      effort: 'medium',
      maxTokens: 4000,
    })
    const line = `- ${article.meta.title}（${pos(p.position)}位・クリック率${pct(p.ctr)}・表示${p.impressions}）`
    const problems: string[] = []
    if (!out.change) problems.push(`変更なし: ${out.reason}`)
    if (out.change && (out.title.length < 25 || out.title.length > 45)) problems.push(`タイトルの長さが範囲外（${out.title.length}字）`)
    if (out.change && (out.excerpt.length < 90 || out.excerpt.length > 160)) problems.push(`抜粋の長さが範囲外（${out.excerpt.length}字）`)
    if (out.change && !numbersInArticle(`${out.title} ${out.excerpt}`, article)) problems.push('記事にない数字を含むため見送り')
    if (problems.length > 0) {
      report.push(`${line} → ${problems.join(' / ')}`)
      continue
    }
    const body = [
      '🔎 SEO担当によるタイトル・説明文の改善です。本文は変えていません（校閲デスクが確認します）。',
      '',
      `**理由**: ${out.reason}`,
      '',
      `| | 変更前 | 変更後 |`,
      `|---|---|---|`,
      `| タイトル | ${article.meta.title} | ${out.title} |`,
      `| 抜粋 | ${article.meta.excerpt} | ${out.excerpt} |`,
      '',
      `**検索の数字（${search.period}）**: 平均${pos(p.position)}位 / クリック率${pct(p.ctr)} / 表示${p.impressions} / クリック${p.clicks}`,
      '',
      queryLines(p, 5),
      '',
      baselineMark(p, 'title'),
    ].join('\n')
    if (DRY_RUN) {
      console.log(`[DRY RUN] ① ${p.slug}\n${body}\n`)
      report.push(`${line} → [DRY RUN] ${out.title}`)
    } else {
      const file = path.join(ARTICLES_DIR, `${p.slug}.md`)
      fs.writeFileSync(file, serializeArticle({ meta: { ...article.meta, title: out.title, excerpt: out.excerpt }, body: article.body }), 'utf-8')
      const url = openPr(p.slug!, `title-${stamp}`, `[SEO] タイトル・説明文: ${out.title}`, body, [file])
      report.push(`${line} → ${url}`)
    }
    touched.add(p.slug!)
    titleChanges++
  }
  if (titleChanges === 0 && lowCtr.length === 0) report.push('- 該当なし')

  // ─── ② あと一歩の記事の改稿 ───
  const nearly = pages
    .filter((p) => editable(p) && p.impressions >= MIN_IMPRESSIONS && p.position > 10 && p.position <= 20)
    .filter((p) => fs.existsSync(path.join(NOTES_DIR, `${p.slug}.md`)))
    .sort((a, b) => b.impressions - a.impressions)
  report.push('', '## ② あと一歩の記事の改稿（11〜20位）')
  let rewrites = 0
  for (const p of nearly) {
    if (rewrites >= MAX_REWRITES) {
      report.push(`- 候補（来週以降）: ${p.slug}（${pos(p.position)}位・表示${p.impressions}）`)
      continue
    }
    const article = loadArticle(p.slug!)!
    const notes = fs.readFileSync(path.join(NOTES_DIR, `${p.slug}.md`), 'utf-8')
    const plan = await callJson<{ feasible: boolean; brief: string; missing: string }>({
      model: MODEL,
      system: loadPersona('seo'),
      user: [
        `この記事は検索で平均${pos(p.position)}位（11〜20位）にいる。検索した人が知りたいことに、記事が正面から答えているかを見て、改稿の狙いを書いてほしい。`,
        '改稿は取材メモの範囲で行う。取材メモにないデータが要るなら feasible を false にし、missing に何が足りないかを書く。',
        '', '## 検索語（表示回数の多い順）', queryLines(p),
        '', '## 記事', `# ${article.meta.title}`, article.body.slice(0, 6000),
        '', '## 取材メモ', notes.slice(0, 6000),
      ].join('\n'),
      schema: {
        type: 'object', additionalProperties: false, required: ['feasible', 'brief', 'missing'],
        properties: {
          feasible: { type: 'boolean' },
          brief: { type: 'string', description: '改稿の狙い（2〜4文）。どの問いに、どの節で、どう答えるか' },
          missing: { type: 'string', description: '足りないデータ（feasible が true なら空文字）' },
        },
      },
      effort: 'medium',
      maxTokens: 4000,
    })
    const line = `- ${article.meta.title}（${pos(p.position)}位・表示${p.impressions}）`
    if (!plan.feasible) {
      report.push(`${line} → 取材メモの範囲では応えきれないため見送り（足りないもの: ${plan.missing}）`)
      continue
    }
    if (DRY_RUN) {
      report.push(`${line} → [DRY RUN] 改稿の狙い: ${plan.brief}`)
    } else {
      await rewrite(p.slug!, plan.brief)
      const body = [
        '🔎 SEO担当による改稿です（ライター → 図版デスクで書き直し、校閲デスクが確認します）。',
        '',
        `**改稿の狙い**: ${plan.brief}`,
        '',
        `**検索の数字（${search.period}）**: 平均${pos(p.position)}位 / クリック率${pct(p.ctr)} / 表示${p.impressions}`,
        '',
        queryLines(p, 5),
        '',
        baselineMark(p, 'rewrite'),
      ].join('\n')
      const url = openPr(p.slug!, `rewrite-${stamp}`, `[SEO] 改稿: ${article.meta.title}`, body, [path.join(ARTICLES_DIR, `${p.slug}.md`)])
      report.push(`${line} → ${url}（狙い: ${plan.brief}）`)
    }
    touched.add(p.slug!)
    rewrites++
  }
  if (nearly.length === 0) report.push('- 該当なし')

  // ─── ③ 記事がない検索語 ───
  const byQuery = new Map<string, SearchRow[]>()
  for (const r of search.rows) byQuery.set(r.query, [...(byQuery.get(r.query) ?? []), r])
  const unserved = [...byQuery.entries()]
    .map(([query, rs]) => {
      const impressions = rs.reduce((a, r) => a + r.impressions, 0)
      const best = rs.filter((r) => r.page.startsWith('/articles/')).sort((a, b) => a.position - b.position)[0]
      return { query, impressions, bestPosition: best?.position ?? null, bestPage: best?.page ?? null }
    })
    .filter((q) => q.impressions >= MIN_IMPRESSIONS && (q.bestPosition === null || q.bestPosition > 20))
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, 10)
  report.push('', '## ③ 記事がない検索語 → 企画候補')
  if (unserved.length === 0) {
    report.push('- 該当なし')
  } else {
    const titles = fs.readdirSync(ARTICLES_DIR).filter((f) => f.endsWith('.md'))
      .map((f) => readArticle(path.join(ARTICLES_DIR, f))?.meta.title).filter(Boolean)
    const { pitches } = await callJson<{ pitches: { query: string; title: string; category: string; hypothesis: string; test: string; answer: string; writer_brief: string }[] }>({
      model: MODEL,
      system: loadPersona('seo'),
      user: [
        `表示はあるのに、合う記事がない（または20位より下の）検索語がある。記事にする価値があるものを最大${MAX_PITCHES}本、企画にしてほしい。`,
        '既存の記事と同じ問いなら企画にしない。NBAと関係のない検索語、時期を過ぎた話題は除く。',
        '', '## 検索語（表示回数の多い順）',
        ...unserved.map((q) => `- 「${q.query}」 表示${q.impressions}` + (q.bestPosition ? ` / いちばん上の記事 ${pos(q.bestPosition)}位（${q.bestPage}）` : ' / 記事の表示なし')),
        '', '## 既存の記事のタイトル', ...titles.map((t) => `- ${t}`),
      ].join('\n'),
      schema: {
        type: 'object', additionalProperties: false, required: ['pitches'],
        properties: {
          pitches: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              required: ['query', 'title', 'category', 'hypothesis', 'test', 'answer', 'writer_brief'],
              properties: {
                query: { type: 'string', description: '応える検索語' },
                title: { type: 'string', description: '仮タイトル（30〜40字、検索語を前半に）' },
                category: { type: 'string', enum: ['player_analysis', 'team_analysis', 'tactics', 'data', 'nfl'] },
                hypothesis: { type: 'string', description: '検索した人が持っている問い・通念（1〜2文）' },
                test: { type: 'string', description: '何を確かめれば答えられるか（1〜2文）' },
                answer: { type: 'string', description: '一般に確認できる事実から言える答え（1〜2文）' },
                writer_brief: { type: 'string', description: 'ライターへの指示（2〜4文）。検索した人が最初に知りたいことから書く' },
              },
            },
          },
        },
      },
      effort: 'medium',
      maxTokens: 6000,
    })
    for (const p of pitches.slice(0, MAX_PITCHES)) {
      const q = unserved.find((u) => u.query === p.query)
      const body = [
        '> 🔎 SEO担当が出した企画候補です（検索の表示はあるのに、合う記事がない検索語）。編集長が審査します。',
        '',
        `**種類**: 定番（検索需要） / **カテゴリ**: \`${p.category}\` / **検索語**: 「${p.query}」（表示${q?.impressions ?? '?'}回・${search.period}）`,
        '', '## 仮説', p.hypothesis,
        '', '## 検証の方法', p.test,
        '', '## 答え（一般に確認できる事実から言える結論）', p.answer,
        '', '## なぜ今日か', `「${p.query}」で検索されているのに、答える記事がない。`,
        '', '## ライターへの指示', p.writer_brief,
        '', '## 取材データ', '（取材データの引用なし。一般に確認できる事実だけで書き、校閲デスクが裏を取る）',
        '', `<!-- newsroom:category=${p.category} kind=evergreen -->`,
      ].join('\n')
      if (DRY_RUN) {
        report.push(`- [DRY RUN] 「${p.query}」→ ${p.title}`)
      } else {
        const num = createIssue(`[企画] ${p.title}`, body, [LABELS.pitch, LABELS.seo])
        report.push(`- 「${p.query}」→ #${num} ${p.title}`)
      }
    }
    if (pitches.length === 0) report.push('- 企画にする価値のある検索語はなかった')
  }

  // ─── ④ 効果の確認 ───
  const recent = await fetchSearchRows(14)
  const recentPages = new Map(aggregate(recent?.rows ?? []).map((p) => [p.slug, p]))
  const evaluated = seoPrs
    .filter((pr) => pr.mergedAt && (Date.now() - new Date(pr.mergedAt).getTime()) / 86_400_000 >= 17)
    .filter((pr) => (Date.now() - new Date(pr.mergedAt!).getTime()) / 86_400_000 <= 90)
    .map((pr) => ({ pr, base: baselineOf(pr) }))
    .filter((x): x is { pr: SeoPr; base: Baseline } => !!x.base)
  report.push('', '## ④ 効果の確認（変更から2週間以上たった記事。変更前の28日 → 直近14日）')
  if (evaluated.length === 0) {
    report.push('- まだ対象なし')
  } else {
    report.push('| 変更 | 順位 | クリック率 | 1日あたり表示 |', '|---|---|---|---|')
    for (const { pr, base } of evaluated) {
      const now = recentPages.get(base.slug)
      const kind = base.kind === 'title' ? 'タイトル' : '改稿'
      report.push(
        now
          ? `| [#${pr.number}](${pr.url}) ${kind}（${base.date}） | ${pos(base.position)} → ${pos(now.position)} | ${pct(base.ctr)} → ${pct(now.ctr)} | ${(base.impressions / 28).toFixed(1)} → ${(now.impressions / 14).toFixed(1)} |`
          : `| [#${pr.number}](${pr.url}) ${kind}（${base.date}） | 直近の表示なし | | |`,
      )
    }
    report.push('', '※ 表示回数が少ない記事は、順位・クリック率が偶然で大きく動く。1件の結果で判断しない。')
  }

  const text = report.join('\n')
  if (DRY_RUN) console.log(text)
  else {
    const num = createIssue(`[SEO] 週次レポート ${todayJST()}`, text, [LABELS.seo])
    // 前週までのレポートは閉じる（開いたまま並ばないように）
    const old = closeOlderIssues('[SEO] 週次レポート', LABELS.seo, num, `新しい週次レポート #${num} が出たため閉じます。`)
    if (old.length) console.log(`🔎 前のレポート ${old.map((o) => `#${o}`).join(', ')} を閉じた`)
  }
  appendSummary(`### 🔎 SEO担当\n${text}`)
  logUsageSummary()
}

main().catch((err) => {
  console.error('❌ SEO担当:', err instanceof Error ? err.message : err)
  process.exit(1)
})
