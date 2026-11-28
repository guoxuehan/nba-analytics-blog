/**
 * 🖼 サムネイル: 図のある記事から、1200×630 のサムネイル画像を作る
 *
 * - 記事の図（作品型の図 :::viz とグラフ ```chart）から、記事タイトルに一番合うものを選び、タイトルと並べて描く
 * - 記事ページと同じ部品・同じフォント（LINE Seed JP）で描き、ブラウザ（Playwright）で画像にする
 * - 出力は public/images/thumbnails/<slug>.jpg（公開処理がこれを見つけて thumbnail_url に設定する）
 * - 図のない記事は何もしない
 *
 * 使い方: npx tsx --tsconfig tsconfig.scripts.json scripts/newsroom/thumbnail.tsx content/articles/<slug>.md [...]
 */
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { renderToStaticMarkup } from 'react-dom/server'
import { chromium } from '@playwright/test'
import sharp from 'sharp'
import { ArticleChart } from '../../app/components/ArticleChart'
import { VizBlock } from '../../app/components/VizBlock'
import { CHART_BLOCK, parseChart } from '../../lib/chart'
import { VIZ_LINE } from '../../lib/viz'
import { readArticle } from './_lib'

const ROOT = process.cwd()
const OUT_DIR = path.join(ROOT, 'public', 'images', 'thumbnails')
const W = 1200
const H = 630

const CATEGORY_LABEL: Record<string, string> = {
  player_analysis: 'PLAYER ANALYSIS',
  team_analysis: 'TEAM ANALYSIS',
  tactics: 'TACTICS',
  data: 'DATA',
}

/** 文中の数字（「48.0%」と「48%」は同じとみなす） */
const numbersIn = (text: string) => new Set((text.match(/\d+(?:\.\d+)?/g) ?? []).map((n) => String(parseFloat(n))))
/** 文中のキーワード（3文字以上のカタカナ語と、2文字以上の漢字の並び） */
const wordsIn = (text: string) => new Set(text.match(/[ァ-ヶー]{3,}|[一-龥]{2,}/g) ?? [])

/**
 * サムネイルに使う図を選ぶ。記事タイトルと共通の数字（2点）とキーワード（1点）が多い図を選び
 * （作品型の図は0.5点加点。同点の比較図には勝たない）、同点なら本文で先に出てくる図にする。
 * タイトルと関係の薄い図や、タイトルと違う数字が大きく載った図は、読者を混乱させるため
 */
function pickFigure(title: string, body: string): { markup: string; title: string } | null {
  const candidates: { el: React.ReactElement; at: number; bonus: number }[] = []
  for (const m of body.matchAll(new RegExp(VIZ_LINE.source, 'gm'))) candidates.push({ el: <VizBlock name={m[1]} />, at: m.index!, bonus: 0.5 })
  for (const m of body.matchAll(new RegExp(CHART_BLOCK.source, 'gm'))) {
    const r = parseChart(m[1])
    if ('spec' in r) candidates.push({ el: <ArticleChart spec={r.spec} />, at: m.index!, bonus: 0 })
  }
  const want = numbersIn(title)
  const wantWords = wordsIn(title)
  let best: { markup: string; title: string; score: number; at: number } | null = null
  for (const c of candidates) {
    const markup = renderToStaticMarkup(c.el)
    if (!markup) continue // 集計前の作品型の図などは何も描かれない
    const figTitle = (markup.match(/class="viz-title">([^<]*)</)?.[1] ?? '').replace(/&amp;/g, '&')
    // 時計図の中央の数字のように、見出し以外で大きく出る数字も比べる
    const hero = markup.match(/class="viz-clock-hero"[^>]*>([^<]*)<!-- -->([^<]*)</)
    const shown = new Set([...numbersIn(figTitle), ...numbersIn(hero ? hero[1] + hero[2] : '')])
    const score =
      [...shown].filter((n) => want.has(n)).length * 2 + [...wordsIn(figTitle)].filter((w) => wantWords.has(w)).length + c.bonus
    if (!best || score > best.score || (score === best.score && c.at < best.at)) best = { markup, title: figTitle, score, at: c.at }
  }
  return best
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

function pageHtml(title: string, category: string, figure: string): string {
  const css = fs
    .readFileSync(path.join(ROOT, 'app', 'globals.css'), 'utf-8')
    // Tailwind の指示（ブラウザが解釈しない）を外す
    .replace(/@import[^;]+;|@variant[^;]+;|@theme[^{]*\{[^}]*\}/g, '')
  const font = (w: number) =>
    `<link rel="stylesheet" href="file://${path.join(ROOT, 'node_modules', '@fontsource', 'line-seed-jp', `${w}.css`)}">`
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8">${font(400)}${font(700)}${font(800)}
<style>${css}
:root { --font-body: 'LINE Seed JP', sans-serif; --font-heading: 'LINE Seed JP', sans-serif; }
html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; background: #fff; }
.thumb { display: flex; width: ${W}px; height: ${H}px; box-sizing: border-box; padding: 56px 48px 48px 64px; gap: 40px; font-family: 'LINE Seed JP', sans-serif; border-top: 10px solid #D32F2F; }
.left { flex: 0 0 470px; display: flex; flex-direction: column; justify-content: space-between; }
.cat { font-size: 18px; font-weight: 800; letter-spacing: 0.12em; color: #D32F2F; }
h1 { margin: 18px 0 0; font-size: 46px; line-height: 1.28; font-weight: 800; letter-spacing: -0.01em; color: #161616; word-break: auto-phrase; }
.brand { font-size: 22px; font-weight: 800; letter-spacing: 0.14em; color: #161616; }
.right { flex: 1; position: relative; overflow: hidden; }
.fig { position: absolute; top: 0; left: 0; width: 620px; transform-origin: top left; }
.fig .viz { margin: 0; }
.fig .viz-source, .fig .viz-table, .fig .viz-tip { display: none; }
</style></head><body><div class="thumb">
<div class="left"><div><div class="cat">${esc(CATEGORY_LABEL[category] ?? 'NBA')}</div><h1>${esc(title)}</h1></div><div class="brand">NBA COURT VISION</div></div>
<div class="right"><div class="fig article-prose">${figure}</div></div>
</div></body></html>`
}

export async function makeThumbnails(files: string[]): Promise<string[]> {
  const jobs = files
    .map((f) => ({ f, a: readArticle(f) }))
    .map(({ f, a }) => ({ f, a, fig: a ? pickFigure(a.meta.title, a.body) : null }))
    .filter((j) => j.a && j.fig)
  if (jobs.length === 0) return []

  fs.mkdirSync(OUT_DIR, { recursive: true })
  const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {})
  const made: string[] = []
  try {
    for (const { a, fig } of jobs) {
      const { meta } = a!
      const html = pageHtml(meta.title, meta.category, fig!.markup)
      const tmp = path.join(os.tmpdir(), `thumb-${meta.slug}.html`)
      fs.writeFileSync(tmp, html, 'utf-8')
      const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })
      await page.goto(`file://${tmp}`, { waitUntil: 'load' })
      await page.evaluate(() => document.fonts.ready)
      // 図を右側の枠に収まる大きさにする
      await page.evaluate(() => {
        const box = document.querySelector('.right') as HTMLElement
        const fig = document.querySelector('.fig') as HTMLElement
        // 小さい図は少し拡大してよい（1.3倍まで）。右側の枠の中で上下左右の中央に置く
        const s = Math.min(box.clientWidth / fig.scrollWidth, box.clientHeight / fig.scrollHeight, 1.3)
        fig.style.transform = `scale(${s})`
        fig.style.left = `${(box.clientWidth - fig.scrollWidth * s) / 2}px`
        fig.style.top = `${(box.clientHeight - fig.scrollHeight * s) / 2}px`
      })
      const png = await page.screenshot({ type: 'png' })
      await page.close()
      const out = path.join(OUT_DIR, `${meta.slug}.jpg`)
      fs.writeFileSync(out, await sharp(png).jpeg({ quality: 86, progressive: true }).toBuffer())
      console.log(`🖼 サムネイル: ${path.relative(ROOT, out)}`)
      made.push(out)
    }
  } finally {
    await browser.close()
  }
  return made
}

const files = process.argv.slice(2)
if (files.length > 0) {
  makeThumbnails(files).catch((err) => {
    console.error('❌ サムネイル:', err instanceof Error ? err.message : err)
    process.exit(1)
  })
}
