/**
 * 🖼 サムネイル: 図のある記事から、1200×630 のサムネイル画像を作る
 *
 * - 記事の図（作品型の図 :::viz とグラフ ```chart）から、記事タイトルに一番合うものを選び、タイトルと並べて描く
 * - 記事ページと同じ部品・同じフォント（LINE Seed JP）で描き、ブラウザ（Playwright）で画像にする
 * - 出力は public/images/thumbnails/<slug>.jpg（公開処理がこれを見つけて thumbnail_url に設定する）
 * - 図のない記事は、タイトルと「タイトルの主役の数字」を大きく置いたタイトルカードにする（背景はコートの線。数字は作らない）
 * - 一覧の小さい枠用に、正方形版（<slug>-sq.jpg）も作る。横長の画像を小さく切り抜くと読めないため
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
import { VizBlockStatic as VizBlock } from '../../app/components/VizBlockStatic'
import { CHART_BLOCK, parseChart } from '../../lib/chart'
import { VIZ_LINE } from '../../lib/viz'
import { readArticle } from './_lib'

const ROOT = process.cwd()
const OUT_DIR = path.join(ROOT, 'public', 'images', 'thumbnails')
const W = 1200
const H = 630
const SQ = 600
/** 注目記事用の絵の大きさ（スマホで図が小さくなりすぎないよう、横長すぎない比率にする） */
const HW = 900
const HH = 560

const CATEGORY_LABEL: Record<string, string> = {
  player_analysis: 'PLAYER ANALYSIS',
  team_analysis: 'TEAM ANALYSIS',
  tactics: 'TACTICS',
  data: 'DATA',
  nfl: 'NFL',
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

/**
 * タイトルの主役の数字（「2勝16敗」「18.4%」「2004年」など）。タイトルに書かれた数字をそのまま使い、作らない
 */
export function heroOf(title: string): string | null {
  // 記事の答えに近い数字ほど優先する（勝敗 → 割合 → 点差・得点などの記録 → 年 → 順位・時間）
  const priority = [
    /\d+勝\d+敗/,
    /\d+(?:\.\d+)?%/,
    /\d+(?:\.\d+)?(?:点差|点|本|試合|アシスト|リバウンド|連勝|連敗)/,
    /\d{4}年/,
    /\d+(?:\.\d+)?(?:位|人|秒|分)/,
  ]
  for (const re of priority) {
    const m = title.match(re)
    if (m) return m[0]
  }
  // 数字がなければ、タイトルの主役の言葉（最初のカタカナ語。「3ポイント」のような数字つきも可）
  const word = (title.match(/\d?[ァ-ヶー・]{4,}/g) ?? []).map((w) => {
      // 「スコッティ・バーンズ」のような人名は姓を、「トライアングル・オフェンス」のような長い語は前半を使う
      const parts = w.replace(/^・|・$/g, '').split('・')
      return parts.length > 1 && parts[0].length < 6 ? parts[parts.length - 1] : parts[0]
    })
    .find((w) => w.length >= 3)
  return word ?? null
}

/** 背景の飾り: バスケットボールのハーフコートの線（データではない） */
function courtSvg(w: number, h: number): string {
  // ゴール側を下にしたハーフコート。幅 w に合わせて拡大する
  const s = w / 500
  const y0 = h - 470 * s
  const t = (x: number, y: number) => `${(x * s).toFixed(1)},${(y0 + y * s).toFixed(1)}`
  return `<svg class="court" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="${(3 * s).toFixed(1)}">
<rect x="${(10 * s).toFixed(1)}" y="${(y0 + 10 * s).toFixed(1)}" width="${(480 * s).toFixed(1)}" height="${(450 * s).toFixed(1)}"/>
<rect x="${(170 * s).toFixed(1)}" y="${(y0 + 270 * s).toFixed(1)}" width="${(160 * s).toFixed(1)}" height="${(190 * s).toFixed(1)}"/>
<circle cx="${(250 * s).toFixed(1)}" cy="${(y0 + 270 * s).toFixed(1)}" r="${(60 * s).toFixed(1)}"/>
<path d="M${t(30, 460)} L${t(30, 320)} A${(220 * s).toFixed(1)},${(220 * s).toFixed(1)} 0 0 1 ${t(470, 320)} L${t(470, 460)}"/>
<circle cx="${(250 * s).toFixed(1)}" cy="${(y0 + 10 * s).toFixed(1)}" r="${(60 * s).toFixed(1)}"/>
<circle cx="${(250 * s).toFixed(1)}" cy="${(y0 + 420 * s).toFixed(1)}" r="${(7.5 * s).toFixed(1)}"/>
<line x1="${(220 * s).toFixed(1)}" y1="${(y0 + 435 * s).toFixed(1)}" x2="${(280 * s).toFixed(1)}" y2="${(y0 + 435 * s).toFixed(1)}"/>
</svg>`
}

/** 背景の飾り: アメフトのフィールドの線（5ヤードごとの線とハッシュマーク。データではない） */
function fieldSvg(w: number, h: number): string {
  const lines: string[] = []
  const n = 10
  for (let i = 0; i <= n; i++) {
    const y = ((h - 20) * i) / n + 10
    lines.push(`<line x1="${(w * 0.04).toFixed(1)}" y1="${y.toFixed(1)}" x2="${(w * 0.96).toFixed(1)}" y2="${y.toFixed(1)}"/>`)
    if (i < n)
      for (const x of [0.36, 0.64]) {
        const yy = y + (h - 20) / n / 2
        lines.push(`<line x1="${(w * x - 8).toFixed(1)}" y1="${yy.toFixed(1)}" x2="${(w * x + 8).toFixed(1)}" y2="${yy.toFixed(1)}"/>`)
      }
  }
  return `<svg class="court" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3">
<rect x="${(w * 0.04).toFixed(1)}" y="10" width="${(w * 0.92).toFixed(1)}" height="${h - 20}"/>
${lines.join('\n')}
</svg>`
}

const bgSvg = (category: string, w: number, h: number) => (category === 'nfl' ? fieldSvg(w, h) : courtSvg(w, h))

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** 図のない記事の右側: コートの線の上に、タイトルの主役の数字を大きく置く */
function titleCard(title: string, category: string): string {
  const hero = heroOf(title)
  return `<div class="card">${bgSvg(category, 640, 520)}<div class="hero-wrap">${
    hero ? `<div class="hero" id="card-hero">${esc(hero)}</div>` : `<div class="hero hero-cat">${esc(CATEGORY_LABEL[category] ?? 'NBA')}</div>`
  }</div></div>`
}

/** 一覧の小さい枠用の正方形版: 主役の数字（なければカテゴリ）だけを大きく */
function squareHtml(title: string, category: string): string {
  const hero = heroOf(title)
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8">${fontLinks()}<style>
html, body { margin: 0; width: ${SQ}px; height: ${SQ}px; overflow: hidden; background: #fff; }
.sq { position: relative; width: ${SQ}px; height: ${SQ}px; box-sizing: border-box; border-top: 14px solid #D32F2F; font-family: 'LINE Seed JP', sans-serif; display: flex; align-items: center; justify-content: center; }
.court { position: absolute; left: 0; bottom: 0; color: #E9E9E9; }
.hero { position: relative; font-weight: 800; color: #D32F2F; letter-spacing: -0.03em; text-align: center; line-height: 1.05; padding: 0 24px; }
.cat { position: absolute; top: 34px; left: 0; right: 0; text-align: center; font-size: 26px; font-weight: 800; letter-spacing: 0.14em; color: #161616; }
</style></head><body><div class="sq">${bgSvg(category, SQ, SQ - 14)}<div class="cat">${esc(CATEGORY_LABEL[category] ?? 'NBA')}</div>
<div class="hero" id="hero">${esc(hero ?? CATEGORY_LABEL[category] ?? 'NBA')}</div></div></body></html>`
}

const fontLinks = () =>
  [400, 700, 800]
    .map((w) => `<link rel="stylesheet" href="file://${path.join(ROOT, 'node_modules', '@fontsource', 'line-seed-jp', `${w}.css`)}">`)
    .join('')

/**
 * トップページの注目記事（暗い背景）に重ねる絵: 図だけ（タイトルなし）、背景は透明、ダークモードの配色
 * 図のない記事は、コートの線と主役の数字
 */
function heroHtml(title: string, category: string, figure: string | null): string {
  const css = fs
    .readFileSync(path.join(ROOT, 'app', 'globals.css'), 'utf-8')
    .replace(/@import[^;]+;|@variant[^;]+;|@theme[^{]*\{[^}]*\}/g, '')
  const hero = heroOf(title)
  return `<!doctype html><html lang="ja" class="dark"><head><meta charset="utf-8">${fontLinks()}
<style>${css}
:root { --font-body: 'LINE Seed JP', sans-serif; --font-heading: 'LINE Seed JP', sans-serif; }
html, body { margin: 0; width: ${HW}px; height: ${HH}px; overflow: hidden; background: transparent !important; }
.box { position: relative; width: ${HW}px; height: ${HH}px; font-family: 'LINE Seed JP', sans-serif; }
.dark .viz, .dark .viz * { --viz-1-muted: rgba(255,255,255,0.26) !important; --viz-gridline: rgba(255,255,255,0.12) !important; --viz-axisline: rgba(255,255,255,0.3) !important; }
.fig { position: absolute; top: 0; left: 0; width: 600px; transform-origin: top left; }
.fig .viz { margin: 0; background: transparent; }
.fig .viz-source, .fig .viz-table, .fig .viz-tip { display: none; }
.court { position: absolute; left: 50%; bottom: 0; transform: translateX(-50%); color: rgba(255,255,255,0.14); }
.hero { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 168px; font-weight: 800; color: #EF5350; letter-spacing: -0.03em; white-space: nowrap; }
</style></head><body><div class="box">${
    figure
      ? `<div class="fig article-prose">${figure}</div>`
      : `${bgSvg(category, 640, 540)}<div class="hero" id="hero">${esc(hero ?? CATEGORY_LABEL[category] ?? 'NBA')}</div>`
  }</div></body></html>`
}

function pageHtml(title: string, category: string, figure: string | null): string {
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
.card { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; }
.card .court { position: absolute; left: 0; bottom: 0; color: #E9E9E9; }
.hero-wrap { position: relative; text-align: center; }
.hero { font-size: 132px; font-weight: 800; color: #D32F2F; letter-spacing: -0.03em; line-height: 1; white-space: nowrap; }
.hero-cat { font-size: 64px; letter-spacing: 0.08em; color: #161616; }
</style></head><body><div class="thumb">
<div class="left"><div><div class="cat">${esc(CATEGORY_LABEL[category] ?? 'NBA')}</div><h1>${esc(title)}</h1></div><div class="brand">${category === 'nfl' ? 'SPORTS ACADEMIA' : 'NBA COURT VISION'}</div></div>
<div class="right">${figure ? `<div class="fig article-prose">${figure}</div>` : titleCard(title, category)}</div>
</div></body></html>`
}

export async function makeThumbnails(files: string[]): Promise<string[]> {
  const jobs = files
    .map((f) => ({ f, a: readArticle(f) }))
    .map(({ f, a }) => ({ f, a, fig: a ? pickFigure(a.meta.title, a.body) : null }))
    .filter((j) => j.a)
  if (jobs.length === 0) return []

  fs.mkdirSync(OUT_DIR, { recursive: true })
  const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {})
  const made: string[] = []
  try {
    for (const { a, fig } of jobs) {
      const { meta } = a!
      const html = pageHtml(meta.title, meta.category, fig?.markup ?? null)
      const tmp = path.join(os.tmpdir(), `thumb-${meta.slug}.html`)
      fs.writeFileSync(tmp, html, 'utf-8')
      const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })
      await page.goto(`file://${tmp}`, { waitUntil: 'load' })
      await page.evaluate(() => document.fonts.ready)
      // 図を右側の枠に収まる大きさにする
      await page.evaluate(() => {
        const box = document.querySelector('.right') as HTMLElement
        const fig = document.querySelector('.fig') as HTMLElement | null
        if (!fig) {
          // タイトルカード（図なし）: 主役の言葉が右側の枠に収まるまで文字を小さくする
          const hero = document.getElementById('card-hero')
          let size = 132
          while (hero && hero.scrollWidth > box.clientWidth - 40 && size > 48) hero.style.fontSize = `${(size -= 4)}px`
          return
        }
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
      console.log(`🖼 サムネイル: ${path.relative(ROOT, out)}${fig ? '' : '（タイトルカード）'}`)
      made.push(out)

      // 正方形版（一覧の小さい枠用）。数字の大きさは枠に収まるように合わせる
      const sqTmp = path.join(os.tmpdir(), `thumb-${meta.slug}-sq.html`)
      fs.writeFileSync(sqTmp, squareHtml(meta.title, meta.category), 'utf-8')
      const sq = await browser.newPage({ viewport: { width: SQ, height: SQ }, deviceScaleFactor: 1 })
      await sq.goto(`file://${sqTmp}`, { waitUntil: 'load' })
      await sq.evaluate(() => document.fonts.ready)
      await sq.evaluate(() => {
        const el = document.getElementById('hero')!
        let size = 220
        el.style.fontSize = `${size}px`
        while ((el.scrollWidth > 540 || el.scrollHeight > 380) && size > 48) el.style.fontSize = `${(size -= 6)}px`
      })
      const sqOut = path.join(OUT_DIR, `${meta.slug}-sq.jpg`)
      fs.writeFileSync(sqOut, await sharp(await sq.screenshot({ type: 'png' })).jpeg({ quality: 86, progressive: true }).toBuffer())
      await sq.close()

      // トップページの注目記事用（透明な PNG）
      const heroTmp = path.join(os.tmpdir(), `thumb-${meta.slug}-hero.html`)
      fs.writeFileSync(heroTmp, heroHtml(meta.title, meta.category, fig?.markup ?? null), 'utf-8')
      const hp = await browser.newPage({ viewport: { width: HW, height: HH }, deviceScaleFactor: 1 })
      await hp.goto(`file://${heroTmp}`, { waitUntil: 'load' })
      await hp.evaluate(() => document.fonts.ready)
      await hp.evaluate(() => {
        const fig = document.querySelector('.fig') as HTMLElement | null
        if (fig) {
          const s = Math.min((900 - 40) / fig.scrollWidth, (560 - 24) / fig.scrollHeight, 1.45)
          fig.style.transform = `scale(${s})`
          fig.style.left = `${(900 - fig.scrollWidth * s) / 2}px`
          fig.style.top = `${(560 - fig.scrollHeight * s) / 2}px`
          return
        }
        const hero = document.getElementById('hero')!
        let size = 168
        while (hero.scrollWidth > 840 && size > 60) hero.style.fontSize = `${(size -= 6)}px`
      })
      const heroOut = path.join(OUT_DIR, `${meta.slug}-hero.png`)
      fs.writeFileSync(heroOut, await sharp(await hp.screenshot({ type: 'png', omitBackground: true })).png({ compressionLevel: 9, palette: true }).toBuffer())
      await hp.close()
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
