/**
 * 記事本文を、記事ページと同じ部品（ArticleContent）でサーバー描画し、読者に見える形を確かめる
 *
 * - グラフが図（figure + svg）として描かれているか
 * - JSON・``` ・::: ・Markdown の記号が、そのまま文字として見えていないか
 * - 見出し・表が描かれているか
 *
 * 描いた HTML は、サイトの CSS を付けたプレビューとして保存する（CI がスクリーンショットを撮る）。
 * 記事ページの本文は DB から読まれるので、記事だけの PR ではサイトのビルドに記事は入らない。
 * そのため「本文が正しく描画されるか」は、ここで同じ部品を使って確かめる。
 */
import * as fs from 'fs'
import * as path from 'path'
import { renderToStaticMarkup } from 'react-dom/server'
import { ArticleContent } from '../../app/components/ArticleContent'
import { CHART_BLOCK, parseChart } from '../../lib/chart'
import { VIZ_LINE } from '../../lib/viz'
import type { Finding } from './article-checks'

/** HTML から、読者に見える文字だけを取り出す */
function visibleText(html: string): string {
  return html
    .replace(/<svg[\s\S]*?<\/svg>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
}

export type RenderResult = { findings: Finding[]; html: string; figures: number }

export function renderCheck(body: string): RenderResult {
  const findings: Finding[] = []
  const add = (level: Finding['level'], message: string) => findings.push({ level, check: '表示', message })

  let html = ''
  try {
    // 作品型の図（:::viz）は記事ではなく毎日の集計データから描かれ、遅延読み込みなのでここでは描かない
    // （名前が一覧にあるかは article-checks.ts で確かめる）
    html = renderToStaticMarkup(<ArticleContent content={body.replace(new RegExp(VIZ_LINE.source, 'gm'), '')} />)
  } catch (err) {
    add('error', `記事ページの部品で描画できません: ${err instanceof Error ? err.message : String(err)}`)
    return { findings, html, figures: 0 }
  }

  // グラフ: 形式の正しいブロックの数だけ、svg を持つ図が描かれているか
  const validCharts = [...body.matchAll(new RegExp(CHART_BLOCK.source, 'gm'))].filter((m) => 'spec' in parseChart(m[1])).length
  const figures = [...html.matchAll(/<figure class="viz"[\s\S]*?<\/figure>/g)].filter((m) => m[0].includes('<svg')).length
  if (figures < validCharts) add('error', `グラフ ${validCharts} 点のうち、図として描かれたのは ${figures} 点です`)

  // 見出し
  const mdH2 = (body.match(/^## .+$/gm) ?? []).length
  const htmlH2 = (html.match(/<h2[ >]/g) ?? []).length
  if (htmlH2 !== mdH2) add('error', `h2 見出しが ${mdH2} 個あるのに、描画されたのは ${htmlH2} 個です`)

  // 表
  const mdTables = (body.match(/^\|[ :|-]+\|[ \t]*$/gm) ?? []).length
  const htmlTables = (html.match(/<table[ >]/g) ?? []).length
  if (htmlTables < mdTables) add('error', `表が ${mdTables} つあるのに、描画されたのは ${htmlTables} つです（区切り行・列数を確認）`)

  // 記号がそのまま見えていないか
  const text = visibleText(html)
  const leaks: [RegExp, string][] = [
    [/```/, '``` がそのまま見えています（コードブロックが閉じていない）'],
    [/:::/, '::: の行がそのまま見えています'],
    [/"series"\s*:|"type"\s*:\s*"(?:bar|line)"/, 'グラフの JSON が文字として見えています'],
    [/\*\*[^*]+\*\*/, '** がそのまま見えています（太字の記法の崩れ）'],
    [/\]\((?:\/|https?:)/, 'リンクの記法 ](…) がそのまま見えています'],
    [/^#{1,6} |\s#{2,6} \S/, '# がそのまま見えています（見出しの記法の崩れ）'],
  ]
  for (const [re, message] of leaks) if (re.test(text)) add('error', message)

  // 画像の alt
  for (const m of html.matchAll(/<img [^>]*>/g)) {
    if (/alt=""/.test(m[0])) add('warn', `alt のない画像があります: ${m[0].slice(0, 80)}`)
  }

  return { findings, html, figures }
}

/** サイトの CSS を付けたプレビュー HTML を書き出す（Tailwind の指示は外す。本文の見た目の確認用） */
export function writePreview(outDir: string, slug: string, title: string, html: string): string {
  const css = fs
    .readFileSync(path.join(process.cwd(), 'app', 'globals.css'), 'utf-8')
    .replace(/^@import[^\n]*\n/gm, '')
  const page = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title.replace(/</g, '&lt;')}</title><style>${css}
body{margin:0;padding:16px;background:var(--bg,#fff);color:var(--text,#111);font-family:system-ui,'Noto Sans JP',sans-serif}
</style></head><body><h1 style="font-size:22px;line-height:1.5">${title.replace(/</g, '&lt;')}</h1>${html}</body></html>`
  fs.mkdirSync(outDir, { recursive: true })
  const file = path.join(outDir, `${slug}.html`)
  fs.writeFileSync(file, page)
  return file
}
