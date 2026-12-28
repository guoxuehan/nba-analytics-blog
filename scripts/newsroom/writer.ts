/**
 * ✍️ ライター: 採用された企画（Issue）から記事を書き、PR で入稿する
 *
 * 使い方: npx tsx scripts/newsroom/writer.ts <issue番号>
 * 出力:
 *   content/articles/<slug>.md … 記事（YAML frontmatter）
 *   content/notes/<slug>.md    … 取材メモ（企画・取材データ・編集長の指示）。校閲デスクが照合に使う
 *   PR（ラベル「入稿」）→ 校閲ワークフローを起動
 */
import * as fs from 'fs'
import * as path from 'path'
import { createClient } from '@supabase/supabase-js'
import { createWriteClient } from '../../lib/supabase-write'
import {
  LENGTH_RANGE,
  articleRules,
  EFFORT,
  MAX_TOKENS,
  MODEL,
  REAL_DATA_INSTRUCTION,
  logUsageSummary,
} from '../auto-generate'
import { removeInvalidCharts, stripCharts } from '../../lib/chart'
import { addCharts } from './graphics-desk'
import { addLinks } from './link-desk'
import { appendNotes, appendSection, boxScoreSection, findGame, firstGameLine } from './boxscore'
import { markupDesk } from './markup-desk'
import { removeUnknownViz } from '../../lib/viz'
import { VALID_CATEGORIES, computeScore } from '../auto-publish'
import { parseDraft } from '../_parse-draft'
import {
  ARTICLES_DIR,
  LABELS,
  NOTES_DIR,
  appendSummary,
  callText,
  commentIssue,
  dispatchWorkflow,
  gh,
  ghJson,
  git,
  loadPersona,
  serializeArticle,
  todayJST,
  withBodyFile,
} from './_lib'

type IssueView = {
  number: number
  title: string
  body: string
  state: string
  labels: { name: string }[]
  comments: { author: { login: string }; body: string }[]
}

async function slugTaken(slug: string): Promise<boolean> {
  if (fs.existsSync(path.join(ARTICLES_DIR, `${slug}.md`))) return true
  if (git(['ls-remote', '--heads', 'origin', `article/${slug}`])) return true
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) return false
  // 非公開にした記事も含めて確かめる。公開キーでは公開中の記事しか読めないので、Edge Function 経由で読む
  // （GitHub の OIDC が使えないときは公開キーで、公開中の記事だけを確かめる）
  try {
    const { data, error } = await createWriteClient().from('articles').select('id').eq('slug', slug).maybeSingle()
    if (!error) return !!data
  } catch {
    // 下の公開キーで確かめる
  }
  const { data } = await createClient(url, key).from('articles').select('id').eq('slug', slug).maybeSingle()
  return !!data
}

async function writeDraft(brief: string, hasData: boolean, hee: boolean): Promise<string> {
  const dataInstruction = hasData ? `\n\n${REAL_DATA_INSTRUCTION}\n\n---\n\n` : '\n\n---\n\n'
  const text = await callText({
    model: MODEL,
    maxTokens: MAX_TOKENS,
    effort: EFFORT,
    system: loadPersona('writer'),
    user: `${articleRules(hee ? 'hee' : 'standard')}${dataInstruction}${brief}`,
  })
  return text.replace(/---XPOST---[\s\S]*?---XPOST---/, '') // X投稿文はマーケ担当が公開時に作る
}

async function main() {
  const issueNumber = parseInt(process.argv[2] ?? process.env.ISSUE ?? '', 10)
  if (!issueNumber) throw new Error('Issue番号を指定してください')

  const issue = ghJson<IssueView>([
    'issue', 'view', String(issueNumber), '--json', 'number,title,body,state,labels,comments',
  ])
  const labels = issue.labels.map((l) => l.name)
  if (issue.state !== 'OPEN' || labels.includes(LABELS.written)) {
    console.log(`✍️ #${issueNumber} は執筆済みまたはクローズ済みのため、スキップします`)
    return
  }

  // 企画本文＋編集長・社長のコメントをまとめて「取材メモ」にする
  const notes = [
    `# 取材メモ: #${issue.number} ${issue.title}`,
    '',
    issue.body.replace(/<!--[\s\S]*?-->/g, '').trim(),
    '',
    '## 編集部のコメント',
    ...issue.comments.map((c) => `- ${c.author.login}: ${c.body.replace(/\s+/g, ' ').trim()}`),
  ].join('\n')
  const hasData = /```text[\s\S]+?```/.test(issue.body)
  // 「へー！」記事: 記者が印を付けた企画か、試合経過の集計（[発見 …]）を根拠にした企画
  const hee = /newsroom:[^>]*\bhee=true\b/.test(issue.body) || /\[発見/.test(issue.body)
  const range = LENGTH_RANGE[hee ? 'hee' : 'standard']

  console.log(`✍️ ライター: #${issue.number} ${issue.title} を執筆中…`)
  const draft = await writeDraft(
    `以下の企画で記事を書け。企画の「取材データ」以外の数字は使わないこと。\n\n${notes}`,
    hasData,
    hee,
  )
  const parsed = parseDraft(draft)
  if (!parsed) throw new Error(`原稿の形式が崩れています。先頭: ${draft.slice(0, 200)}`)
  const { meta } = parsed
  // ライターはグラフを書かない（図版デスクの担当）。紛れ込んだ崩れたブロックは外す
  let { body } = removeInvalidCharts(removeUnknownViz(parsed.body).body)

  // 📈 図版デスク: 主張を支えるグラフを0〜2点入れる（失敗しても図なしで入稿する）
  let graphics = '図なし'
  try {
    const result = await addCharts(body, notes, meta.title)
    body = result.body
    for (const d of result.dropped) console.warn(`  ⚠️  図版デスク: 図を外しました — ${d}`)
    for (const a of result.added) console.log(`  📈 図版デスク: ${a.title}（${a.reason}）`)
    graphics = result.added.length > 0 ? result.added.map((a) => `「${a.title}」`).join('、') : '図なし（不要と判断）'
  } catch (err) {
    console.warn(`  ⚠️  図版デスク: 失敗したため図なしで入稿します — ${err instanceof Error ? err.message : err}`)
    graphics = '図なし（図版デスクが失敗）'
  }

  // 🔗 リンク担当: 関連する自社記事へのリンクを0〜2本入れる（失敗してもリンクなしで入稿する）
  let links = 'なし'
  try {
    const result = await addLinks({ meta: { ...meta, issue: issue.number }, body })
    body = result.body
    if (result.added.length > 0) links = result.added.map((a) => `「${a.anchor}」→ ${a.title}`).join(' / ')
    for (const a of result.added) console.log(`  🔗 リンク担当: 「${a.anchor}」→ ${a.slug}`)
  } catch (err) {
    console.warn(`  ⚠️  リンク担当: 失敗したためリンクなしで入稿します — ${err instanceof Error ? err.message : err}`)
  }
  // 🏷 SEOマークアップ担当: タイトル・説明文・タグ・slug・見出しを、検索での見え方に合わせて整える（本文の数字は変えない）
  let markup = 'なし'
  try {
    const result = await markupDesk(meta, body)
    Object.assign(meta, result.meta)
    body = result.body
    markup = result.changes.join(' / ')
    for (const c of result.changes) console.log(`  🏷 マークアップ担当: ${c}`)
  } catch (err) {
    console.warn(`  ⚠️  マークアップ担当: 失敗したためそのまま入稿します — ${err instanceof Error ? err.message : err}`)
    markup = '失敗（そのまま入稿）'
  }
  // 📋 試合の選手データ: 速報の企画で、取材データに試合の行があれば、最初の試合の選手成績の表を記事の最後に付ける
  // （「A 対 B 試合 選手データ」の検索に答えるため。数字は ESPN の記録をそのまま表にし、取材メモにも同じ表を足す）
  let notesOut = notes
  if (/newsroom:[^>]*\bkind=news\b/.test(issue.body)) {
    try {
      const line = firstGameLine(issue.body)
      const game = line ? await findGame(line.date, line.teams) : null
      const section = game ? await boxScoreSection(game) : null
      if (section) {
        body = appendSection(body, section)
        notesOut = appendNotes(notes, section)
        console.log(`  📋 選手データ: ${section.heading}`)
      }
    } catch (err) {
      console.warn(`  ⚠️  選手データ: 取れなかったため表なしで入稿します — ${err instanceof Error ? err.message : err}`)
    }
  }
  // カテゴリは企画（編集長が採用したもの）を優先する。ライターやマークアップ担当が選び直すと、
  // NFL の記事が data（サイトでは「NBA データ」）に入ることがあったため（2026-12）
  const planned = issue.body.match(/newsroom:category=(\w+)/)?.[1] ?? issue.body.match(/\*\*カテゴリ\*\*: `(\w+)`/)?.[1]
  if (planned && VALID_CATEGORIES.includes(planned)) meta.category = planned
  else if (!VALID_CATEGORIES.includes(meta.category)) meta.category = 'player_analysis'
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(meta.slug)) {
    meta.slug = meta.slug.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `article-${issue.number}`
  }
  if (await slugTaken(meta.slug)) meta.slug = `${meta.slug}-${todayJST().replace(/-/g, '')}`

  const articlePath = path.join(ARTICLES_DIR, `${meta.slug}.md`)
  const notesPath = path.join(NOTES_DIR, `${meta.slug}.md`)
  fs.mkdirSync(ARTICLES_DIR, { recursive: true })
  fs.mkdirSync(NOTES_DIR, { recursive: true })
  fs.writeFileSync(articlePath, serializeArticle({ meta: { ...meta, issue: issue.number, format: hee ? 'hee' : undefined }, body }), 'utf-8')
  fs.writeFileSync(notesPath, notesOut + '\n', 'utf-8')
  const score = computeScore(articlePath)
  const charCount = stripCharts(body).length
  console.log(`  slug: ${meta.slug} / ${charCount}字 / スコア ${score}点`)

  // ブランチを切って入稿
  const branch = `article/${meta.slug}`
  git(['checkout', '-b', branch])
  git(['add', articlePath, notesPath])
  git(['commit', '-m', `入稿: ${meta.title}\n\nRefs #${issue.number}`])
  git(['push', '-u', 'origin', branch])

  const prBody = [
    `✍️ ライターが入稿しました（📈 図版は図版デスク）。校閲デスクがファクトチェックと校正を行います。`,
    '',
    `Closes #${issue.number}`,
    '',
    '| 項目 | 値 |',
    '|---|---|',
    `| タイトル | ${meta.title} |`,
    `| カテゴリ | \`${meta.category}\` |`,
    `| 型 | ${hee ? '「へー！」記事' : '通常'}（目安 ${range.min.toLocaleString()}〜${range.max.toLocaleString()}字） |`,
    `| 文字数 | ${charCount}字 |`,
    `| 図版 | ${graphics} |`,
    `| 関連記事へのリンク | ${links} |`,
    `| SEOマークアップ | ${markup.replace(/\|/g, '／')} |`,
    `| 品質スコア（機械判定） | ${score}点 |`,
    '',
    `**抜粋**: ${meta.excerpt}`,
    '',
    '---',
    `公開を止めたいときは \`${LABELS.hold}\` ラベルを付けてください。修正を頼むときは \`@claude\` とコメントしてください。`,
  ].join('\n')
  const prUrl = withBodyFile(prBody, (file) =>
    gh(['pr', 'create', '--head', branch, '--title', `[入稿] ${meta.title}`, '--body-file', file, '--label', LABELS.manuscript]),
  )
  const prNumber = prUrl.split('/').pop()!
  console.log(`  PR: ${prUrl}`)

  commentIssue(issue.number, `✍️ **ライター: 入稿しました** → ${prUrl}`)
  gh(['issue', 'edit', String(issue.number), '--remove-label', LABELS.approved, '--add-label', LABELS.written])
  dispatchWorkflow('newsroom-review.yml', { pr: prNumber })

  appendSummary(`### ✍️ ライター\n- #${issue.number} → ${prUrl}（${charCount}字 / ${score}点 / 図版: ${graphics}）`)
  logUsageSummary()
}

main().catch((err) => {
  const msg = err instanceof Error ? err.message : String(err)
  console.error('❌ ライター:', msg)
  // 失敗を企画Issueに残し、人間が気づけるようにする
  const issueNumber = process.argv[2] ?? process.env.ISSUE
  if (issueNumber) {
    try {
      commentIssue(parseInt(issueNumber, 10), `✍️ **ライター: 執筆に失敗しました**\n\n\`\`\`\n${msg.slice(0, 1000)}\n\`\`\`\n\n\`${LABELS.approved}\` ラベルを付け直すと再挑戦します。`)
      gh(['issue', 'edit', issueNumber, '--remove-label', LABELS.approved, '--add-label', LABELS.needsHuman])
    } catch {
      // コメントに失敗しても元のエラーで終了する
    }
  }
  process.exit(1)
})
