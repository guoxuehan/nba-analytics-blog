/**
 * 記事の公開前チェック
 *
 * 記事PRを人に見せる前に、必ずこれを通す（手順は docs/article-verification.md、方針は EDITORIAL.md）。
 *
 * 使い方:
 *   npm run article:verify -- content/articles/<slug>.md   … 指定した記事
 *   npm run article:verify -- --changed origin/master      … そのブランチで変わった記事
 *   npm run article:verify -- --all --report-only          … 全記事の点検（失敗にしない）
 *
 * オプション:
 *   --offline       本番のサイトマップを読まない（記事リンクはリポジトリ内の記事だけで照合）
 *   --no-render     表示の検査をしない（react などの依存がない環境用）
 *   --no-score      品質スコアを出さない（supabase などの依存がない環境用）
 *   --preview DIR   描画した本文を DIR/<slug>.html に書き出す（スクリーンショット用）
 *   --report-only   問題があっても終了コードを 0 にする
 *
 * 終了コード: error が1つでもあれば 1（--report-only を除く）
 */
import * as fs from 'fs'
import * as path from 'path'
import { execFileSync } from 'child_process'
import { ARTICLES_DIR, ROOT, checkArticle, fetchLiveSlugs, type ArticleReport, type Finding } from './article-checks'

const args = process.argv.slice(2)
const flag = (name: string) => args.includes(name)
const option = (name: string) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

const QUALITY_THRESHOLD = parseInt(process.env.QUALITY_THRESHOLD ?? '70', 10)
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://sports-academia.com'

function targetFiles(): string[] {
  if (flag('--all')) {
    return fs
      .readdirSync(ARTICLES_DIR)
      .filter((f) => f.endsWith('.md'))
      .map((f) => path.join(ARTICLES_DIR, f))
  }
  const base = option('--changed')
  if (base) {
    const out = execFileSync('git', ['diff', '--name-only', '--diff-filter=AM', `${base}...HEAD`, '--', 'content/articles', 'content/notes'], {
      encoding: 'utf-8',
    })
    // 取材メモだけを直した場合も、その記事を検査し直す
    const slugs = new Set(
      out
        .split('\n')
        .filter((f) => f.endsWith('.md'))
        .map((f) => path.basename(f, '.md')),
    )
    return [...slugs].map((s) => path.join(ARTICLES_DIR, `${s}.md`)).filter((f) => fs.existsSync(f))
  }
  const skip = new Set(['--preview'])
  return args
    .filter((a, i) => !a.startsWith('--') && !skip.has(args[i - 1] ?? ''))
    .map((a) => path.resolve(a))
}

type Result = ArticleReport & { score: number | null; figures: number | null; preview: string | null }

async function main() {
  const files = targetFiles()
  if (files.length === 0) {
    console.log('検査する記事がありません')
    return
  }

  const liveSlugs = flag('--offline') ? null : await fetchLiveSlugs(SITE_URL)
  if (!flag('--offline') && !liveSlugs) console.warn(`⚠️  ${SITE_URL}/sitemap.xml を読めませんでした。記事リンクはリポジトリ内の記事だけで照合します`)

  // 依存のある検査は、必要なときだけ読み込む（npm install していない環境でも形式・数字・リンクは検査できるように）
  const computeScore = flag('--no-score') ? null : (await import('../auto-publish')).computeScore
  const render = flag('--no-render') ? null : await import('./render-article')
  const previewDir = option('--preview')

  const results: Result[] = []
  for (const file of files) {
    const report = checkArticle(file, { liveSlugs })
    const result: Result = { ...report, score: null, figures: null, preview: null }
    if (computeScore) {
      result.score = computeScore(file)
      if (result.score < QUALITY_THRESHOLD) {
        report.findings.push({ level: 'error', check: '品質スコア', message: `${result.score}点（基準 ${QUALITY_THRESHOLD}点）` })
      }
    }
    if (render) {
      const body = fs.readFileSync(file, 'utf-8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
      const rendered = render.renderCheck(body)
      result.figures = rendered.figures
      report.findings.push(...rendered.findings)
      if (previewDir && rendered.html) result.preview = render.writePreview(previewDir, report.slug, report.title, rendered.html)
    }
    results.push(result)
  }

  const markdown = toMarkdown(results)
  console.log(markdown)
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`)
  const out = option('--out')
  if (out) fs.writeFileSync(out, markdown)

  const errors = results.reduce((n, r) => n + r.findings.filter((f) => f.level === 'error').length, 0)
  if (errors > 0 && !flag('--report-only')) process.exit(1)
}

function detail(label: string, items: string[]): string {
  if (!items.length) return ''
  return `／${label} ${items.length}: ${items.slice(0, 4).join('、')}${items.length > 4 ? ' ほか' : ''}`
}

function toMarkdown(results: Result[]): string {
  const lines: string[] = ['## 記事の公開前チェック', '']
  if (results.length > 1) {
    const failed = results.filter((r) => r.findings.some((f) => f.level === 'error'))
    lines.push(`${results.length}本を検査。要修正 ${failed.length}本。`, '')
  }
  for (const r of results) {
    const errors = r.findings.filter((f) => f.level === 'error')
    const warns = r.findings.filter((f) => f.level === 'warn')
    lines.push(`### ${errors.length ? '❌' : warns.length ? '⚠️' : '✅'} ${r.title || r.slug}`)
    lines.push(`\`${path.relative(ROOT, r.file) || r.file}\``, '')
    lines.push('| 項目 | 結果 |', '|---|---|')
    lines.push(`| 品質スコア | ${r.score === null ? '—（未実行）' : `${r.score}点`} |`)
    lines.push(`| 数字の照合 | ${r.numbers.matched}/${r.numbers.total} が取材メモと一致${detail('四捨五入', r.numbers.rounded)}${detail('本文の計算', r.numbers.derived)} |`)
    lines.push(`| 図 | グラフ ${r.charts}点${r.figures === null ? '' : `（描画 ${r.figures}点）`}${r.viz.length ? `、作品型 ${r.viz.join(', ')}` : ''} |`)
    lines.push(`| リンク | サイト内 ${r.internalLinks.length}、外部 ${r.externalLinks.length} |`)
    lines.push('')
    const list = (items: Finding[], head: string) => {
      if (!items.length) return
      lines.push(`**${head}**`)
      for (const f of items) lines.push(`- [${f.check}] ${f.message}`)
      lines.push('')
    }
    list(errors, '要修正（直すまで公開しない）')
    list(warns, '目で確かめる')
  }
  return lines.join('\n')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
