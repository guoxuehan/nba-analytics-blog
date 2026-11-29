/**
 * ✍️ 改稿: 公開済みの記事を、いまの執筆ルールで書き直す（ライター → 図版デスク）
 *
 * 使い方: npx tsx scripts/newsroom/rewrite.ts <slug> [<slug> ...]
 * - 取材メモ（content/notes/<slug>.md）だけを根拠に書き直す。slug・カテゴリ・issue は変えない
 * - 「へー！」記事（format: hee、または取材メモが試合経過の集計を根拠にしている）は短い字数帯で書く
 * - 校閲は別に行う（校閲デスクの手順で原稿を確かめてから公開する）
 */
import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'
import { EFFORT, MAX_TOKENS, MODEL, REAL_DATA_INSTRUCTION, articleRules, logUsageSummary } from '../auto-generate'
import { removeInvalidCharts, stripCharts } from '../../lib/chart'
import { removeUnknownViz } from '../../lib/viz'
import { computeScore } from '../auto-publish'
import { parseDraft } from '../_parse-draft'
import { addCharts } from './graphics-desk'
import { ARTICLES_DIR, NOTES_DIR, callText, loadPersona, readArticle, serializeArticle } from './_lib'

/** 「へー！」記事か: 記事に印があるか、取材メモが試合経過の集計（発見データ・図版データ）を根拠にしているか */
function isHee(meta: { format?: string }, notes: string): boolean {
  return meta.format === 'hee' || /\[発見|図版データの集計|試合経過データ（play-by-play）を集計/.test(notes)
}

/**
 * @param brief 追加の指示（SEO担当の「検索した人が知りたいこと」など）。取材メモの範囲で応える
 */
export async function rewrite(slug: string, brief?: string): Promise<void> {
  const articlePath = path.join(ARTICLES_DIR, `${slug}.md`)
  const notesPath = path.join(NOTES_DIR, `${slug}.md`)
  const current = readArticle(articlePath)
  if (!current) throw new Error('記事ファイルがありません')
  if (!fs.existsSync(notesPath)) throw new Error('取材メモがないため、根拠を確かめて書き直せません')
  const notes = fs.readFileSync(notesPath, 'utf-8')
  const hee = isHee(current.meta, notes)
  const hasData = /```text[\s\S]+?```/.test(notes)

  console.log(`✍️ 改稿: ${slug}（${hee ? '「へー！」記事' : '通常'}）`)
  const draft = await callText({
    model: MODEL,
    maxTokens: MAX_TOKENS,
    effort: EFFORT,
    system: loadPersona('writer'),
    user: [
      articleRules(hee ? 'hee' : 'standard'),
      hasData ? REAL_DATA_INSTRUCTION : '',
      '---',
      '以下の企画で記事を書け。企画の「取材データ」以外の数字は使わないこと。',
      '企画に「答え」の欄がなければ、取材データから言える答えを先に1文で決めてから書くこと。',
      brief ? `\n## 今回の改稿の狙い\n${brief}\n（取材データにない数字や事実は足さない。狙いに応えきれない部分は、そのままにする）` : '',
      '',
      notes,
    ]
      .filter(Boolean)
      .join('\n\n'),
  })
  const parsed = parseDraft(draft)
  if (!parsed) throw new Error(`原稿の形式が崩れています。先頭: ${draft.slice(0, 200)}`)
  let { body } = removeInvalidCharts(removeUnknownViz(parsed.body).body)

  // 📈 図版デスク（失敗しても図なしで続ける）
  try {
    const result = await addCharts(body, notes, parsed.meta.title)
    body = result.body
    for (const d of result.dropped) console.warn(`  ⚠️  図版デスク: 図を外しました — ${d}`)
    for (const a of result.added) console.log(`  📈 図版デスク: ${a.title}`)
  } catch (err) {
    console.warn(`  ⚠️  図版デスク: 失敗 — ${err instanceof Error ? err.message : err}`)
  }

  // slug・カテゴリ・issue は公開中の記事のまま。タイトル・抜粋・タグは書き直した原稿に合わせる
  const meta = {
    ...parsed.meta,
    slug: current.meta.slug,
    category: current.meta.category,
    issue: current.meta.issue,
    format: hee ? ('hee' as const) : undefined,
  }
  fs.writeFileSync(articlePath, serializeArticle({ meta, body }), 'utf-8')
  const before = stripCharts(current.body).length
  const after = stripCharts(body).length
  const figures = (s: string) => (s.match(/^```chart|^:::viz /gm) ?? []).length
  console.log(
    `  ${before}字 → ${after}字 / 図 ${figures(current.body)} → ${figures(body)} / スコア ${computeScore(articlePath)}点`,
  )
}

async function main() {
  const slugs = process.argv.slice(2)
  if (slugs.length === 0) throw new Error('slug を指定してください')
  let failed = 0
  for (const slug of slugs) {
    try {
      await rewrite(slug)
    } catch (err) {
      console.error(`❌ ${slug}: ${err instanceof Error ? err.message : err}`)
      failed++
    }
  }
  logUsageSummary()
  if (failed > 0) process.exit(1)
}

const isMain = process.argv[1] ? path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) : false
if (isMain) main()
