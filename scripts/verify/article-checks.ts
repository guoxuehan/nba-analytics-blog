/**
 * 記事の公開前チェック（機械で確かめられる部分）
 *
 * ここには npm の依存を使わない検査だけを置く（ローカルで npm install しなくても動かせるように）。
 * 品質スコアと表示（描画）の検査は verify-article.ts が CI で足す。
 *
 * 検査の結果は「error（直すまで公開しない）」と「warn（人が目で確かめる）」に分ける。
 * 方針は EDITORIAL.md、手順は docs/article-verification.md。
 */
import * as fs from 'fs'
import * as path from 'path'
import { parseDraft } from '../_parse-draft'
import { CHART_BLOCK, parseChart } from '../../lib/chart'
import { VIZ_CATALOG, VIZ_LINE } from '../../lib/viz'
import { SHOP_LINE } from '../../lib/affiliates'
import { MERGED_ARTICLES } from '../../lib/merged-articles'
import { SLUG_PATTERN } from '../../lib/slug'

export type Level = 'error' | 'warn'
export type Finding = { level: Level; check: string; message: string }

export const ROOT = process.cwd()
export const ARTICLES_DIR = path.join(ROOT, 'content', 'articles')
export const NOTES_DIR = path.join(ROOT, 'content', 'notes')

const VALID_CATEGORIES = ['player_analysis', 'team_analysis', 'tactics', 'data', 'nfl']

/** 書きかけの印。本文に残っていたら公開しない */
const LEFTOVER_MARKERS = ['TODO', 'TBD', 'FIXME', '要確認', '（仮）', '〇〇', 'XX', '??', '？？']

// ─── 数字 ────────────────────────────────────────────────────────

/** 全角の数字・記号を半角にする */
export function toHalfWidth(s: string): string {
  return s.replace(/[０-９．，％]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
}

/**
 * 本文から、読者が読む文章だけを取り出す
 * （グラフの JSON、:::viz / :::shop の行、リンク先の URL、画像、HTML コメント、コードを除く）
 */
export function proseOf(body: string): string {
  return body
    .replace(new RegExp(CHART_BLOCK.source, 'gm'), '')
    .replace(/^```[\s\S]*?^```[ \t]*$/gm, '')
    .replace(new RegExp(VIZ_LINE.source, 'gm'), '')
    .replace(/^:::shop[ \t]+.+$/gm, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/`[^`\n]*`/g, '')
}

/**
 * 数字ではなく用語の一部として出てくる表記（「3P」「第4Q」「2点コンバージョン」など）。
 * これらは照合の対象から外す。外すのは、数字そのものが事実の主張ではないものだけにする。
 */
const TERM_AFTER = /^(P[%A-Za-z]?|Q|ポイントシュート|点シュート|点コンバージョン|rd|nd|st|th|-for-1|対1|on1|D\b)/
const TERM_BEFORE = /(第|Q|ステージ|ラウンド)$/

export type NumberToken = { value: string; context: string; index: number }

/** 文章中の数字（1,500 / 57.3 / ２０２６ など）を、前後の文脈と一緒に取り出す */
export function extractNumbers(prose: string): NumberToken[] {
  const text = toHalfWidth(prose)
  const tokens: NumberToken[] = []
  // 「2004-05」のようなシーズン表記は1つの値として扱う
  for (const m of text.matchAll(/\d{4}-\d{2}(?!\d)|\d+(?:,\d{3})*(?:\.\d+)?/g)) {
    const index = m.index ?? 0
    const after = text.slice(index + m[0].length, index + m[0].length + 12)
    const before = text.slice(Math.max(0, index - 4), index)
    if (TERM_AFTER.test(after) || TERM_BEFORE.test(before)) continue
    // 「2-for-1」の 2 など、英字と地続きの数字は用語として扱う
    if (/[A-Za-z]$/.test(before) && !/[A-Za-z]{2,}$/.test(before)) continue
    const start = Math.max(0, index - 14)
    const context = text.slice(start, index + m[0].length + 10).replace(/\s+/g, ' ')
    tokens.push({ value: m[0].replace(/,/g, ''), context, index })
  }
  return tokens
}

/** 取材メモを照合しやすい形にする（全角→半角、桁区切りのカンマを外す） */
export function normalizeNotes(notes: string): string {
  const text = toHalfWidth(notes).replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
  // 2026-09-02 のような日付は、本文の「2026年9月2日」「9月」とも照合できるように書き足す
  const dates = [...text.matchAll(/(\d{4})-(\d{1,2})-(\d{1,2})/g)].map((m) => `${m[1]}年${Number(m[2])}月${Number(m[3])}日`)
  return dates.length ? `${text}\n${dates.join(' ')}` : text
}

/** 取材メモに出てくる数字（小数を含むものだけ。四捨五入の照合に使う） */
export function decimalsIn(normalizedNotes: string): string[] {
  return [...normalizedNotes.matchAll(/\d+\.\d+/g)].map((m) => m[0])
}

/**
 * 本文の値が、取材メモの値を四捨五入したものか（メモ 4.07 → 本文 4.1 など）。
 * 一致した元の値を返す。本文の値に小数がないとき（57.3 → 57）は対象にしない
 */
export function roundedFrom(value: string, notesDecimals: string[]): string | null {
  const digits = value.includes('.') ? value.split('.')[1].length : 0
  if (digits === 0) return null
  for (const n of notesDecimals) {
    if (n.split('.')[1].length <= digits) continue
    if (Number(n).toFixed(digits) === Number(value).toFixed(digits)) return n
  }
  return null
}

/**
 * 本文の値が、同じ段落にある（取材メモと一致した）2つの数字の差か和か。
 * 「23得点なので、アヴディヤが8点上回っている」の 8 のように、本文で計算して見せた数字を拾う。
 * 段落の外の数字や、メモにない数字どうしの計算は認めない（何でも一致してしまうため）
 */
export function derivedFrom(t: NumberToken, all: NumberToken[], text: string, normalizedNotes: string): string | null {
  const paragraphStart = text.lastIndexOf('\n\n', t.index) + 1
  const end = text.indexOf('\n\n', t.index)
  const paragraphEnd = end === -1 ? text.length : end
  const peers = all
    .filter((o) => o !== t && o.index >= paragraphStart && o.index < paragraphEnd && inNotes(o.value, normalizedNotes))
    .map((o) => Number(o.value))
  const v = Number(t.value)
  const digits = t.value.includes('.') ? t.value.split('.')[1].length : 0
  const same = (x: number) => Math.abs(x - v) < 10 ** -digits / 2 + 1e-9
  for (let i = 0; i < peers.length; i++) {
    for (let j = i + 1; j < peers.length; j++) {
      const [a, b] = [peers[i], peers[j]]
      if (same(Math.abs(a - b))) return `${Math.max(a, b)}−${Math.min(a, b)}`
      if (same(a + b)) return `${a}＋${b}`
    }
  }
  return null
}

/** 「78.9%」が、取材メモの勝率「0.789」を百分率に直したものか */
export function percentOf(value: string, normalizedNotes: string): string | null {
  const ratio = (Number(value) / 100).toFixed(3)
  if (!Number.isFinite(Number(value)) || Number(value) > 100) return null
  return inNotes(ratio, normalizedNotes) ? ratio : null
}

/** 取材メモに書かなくてよい、競技の決まった数（「82試合」「48分」など） */
const LEAGUE_CONSTANTS = /^(82試合|48分|12分|162試合|17試合|16試合|60試合|5人|11人|9人|4クォーター|24秒)/

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 値が取材メモに書かれているか。「35.1」と「35.10」、「1500」と「1,500」のような表記ゆれは許す。
 * 前後が数字（「35」が「135」や「35.1」の一部）のときは一致とみなさない
 */
export function inNotes(value: string, normalizedNotes: string): boolean {
  const season = value.match(/^(\d{4})-(\d{2})$/)
  if (season) {
    const full = `${season[1]}-${Number(season[1]) + 1}`
    return normalizedNotes.includes(value) || normalizedNotes.includes(full) || normalizedNotes.includes(`${season[1]}-${season[2]}`)
  }
  const forms = new Set([value])
  if (value.includes('.')) {
    forms.add(value.replace(/0+$/, '').replace(/\.$/, ''))
    forms.add(`${value}0`)
  } else {
    forms.add(`${value}.0`)
  }
  return [...forms].some((f) => new RegExp(`(^|[^0-9.])${escapeRe(f)}(?![0-9]|\\.[0-9])`).test(normalizedNotes))
}

// ─── リンク ──────────────────────────────────────────────────────

/** 記事にリンクできるサイト内のページ（app/ のディレクトリから。動的ルートは別に照合） */
function staticRoutes(): Set<string> {
  const appDir = path.join(ROOT, 'app')
  const routes = new Set<string>(['/'])
  for (const entry of fs.readdirSync(appDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('_') || entry.name.startsWith('(')) continue
    if (['api', 'components', 'fonts', 'admin', 'no-track'].includes(entry.name)) continue
    if (fs.existsSync(path.join(appDir, entry.name, 'page.tsx')) || fs.existsSync(path.join(appDir, entry.name, 'route.ts'))) {
      routes.add(`/${entry.name}`)
    }
  }
  return routes
}

/** lib/teams.ts・lib/players.ts の定義から slug の一覧を読む（どちらも DB に依存するので import しない） */
function slugsFrom(file: string, pattern: RegExp, transform: (s: string) => string = (s) => s): Set<string> {
  const src = fs.readFileSync(path.join(ROOT, file), 'utf-8')
  return new Set([...src.matchAll(pattern)].map((m) => transform(m[1])))
}

let cachedTeams: Set<string> | null = null
let cachedPlayers: Set<string> | null = null
function teamSlugs(): Set<string> {
  // t('ATL', ...) の形で並んでいる。slug は略称の小文字
  cachedTeams ??= slugsFrom('lib/teams.ts', /^\s*t\(\s*'([A-Z]{2,4})'/gm, (s) => s.toLowerCase())
  return cachedTeams
}
function playerSlugs(): Set<string> {
  cachedPlayers ??= slugsFrom('lib/players.ts', /^\s*p\(\s*'([a-z0-9-]+)'/gm)
  return cachedPlayers
}

/** リポジトリにある記事の slug（公開済みかどうかは別に本番のサイトマップで確かめる） */
export function repoArticleSlugs(): Set<string> {
  return new Set(
    fs
      .readdirSync(ARTICLES_DIR)
      .filter((f) => f.endsWith('.md'))
      .map((f) => f.replace(/\.md$/, '')),
  )
}

export type LinkContext = {
  /** 本番のサイトマップに載っている記事の slug。取れなかったときは null */
  liveSlugs: Set<string> | null
}

// ─── 検査 ────────────────────────────────────────────────────────

export type ArticleReport = {
  file: string
  slug: string
  title: string
  findings: Finding[]
  numbers: { total: number; matched: number; unmatched: NumberToken[]; rounded: string[]; derived: string[] }
  charts: number
  viz: string[]
  internalLinks: string[]
  externalLinks: string[]
}

export function checkArticle(file: string, ctx: LinkContext): ArticleReport {
  const findings: Finding[] = []
  const add = (level: Level, check: string, message: string) => findings.push({ level, check, message })
  const content = fs.readFileSync(file, 'utf-8')
  const parsed = parseDraft(content)
  const base = path.basename(file, '.md')
  const report: ArticleReport = {
    file: path.relative(ROOT, file),
    slug: base,
    title: '',
    findings,
    numbers: { total: 0, matched: 0, unmatched: [], rounded: [], derived: [] },
    charts: 0,
    viz: [],
    internalLinks: [],
    externalLinks: [],
  }

  // 1. 形式（frontmatter）
  if (!parsed) {
    add('error', '形式', 'frontmatter を読めません（--- で囲んだ YAML が先頭に必要）')
    return report
  }
  const { meta, body } = parsed
  report.title = meta.title ?? ''
  const isHee = /^format:\s*hee\s*$/m.test(content)
  if (!meta.title) add('error', '形式', 'title がありません')
  if (meta.slug !== base) add('error', '形式', `slug（${meta.slug}）とファイル名（${base}）が違います`)
  if (!SLUG_PATTERN.test(meta.slug ?? '')) add('error', '形式', `slug が英小文字・数字・ハイフンだけになっていません: "${meta.slug}"`)
  if (!VALID_CATEGORIES.includes(meta.category)) add('error', '形式', `category が不正です: "${meta.category}"（${VALID_CATEGORIES.join(' / ')}）`)
  const titleLen = [...(meta.title ?? '')].length
  if (titleLen < 30 || titleLen > 40) add('warn', '形式', `title が ${titleLen} 字（目安 30〜40 字）`)
  const excerptLen = [...(meta.excerpt ?? '')].length
  if (excerptLen < 100 || excerptLen > 150) add('warn', '形式', `excerpt が ${excerptLen} 字（目安 100〜150 字）`)
  const tagCount = meta.tags?.length ?? 0
  if (tagCount < 5 || tagCount > 7) add('warn', '形式', `tags が ${tagCount} 個（目安 5〜7 個）`)

  // 2. 書きかけの印
  const prose = proseOf(body)
  for (const marker of LEFTOVER_MARKERS) {
    if (prose.includes(marker)) add('error', '書きかけ', `本文に「${marker}」が残っています`)
  }

  // 3. 取材メモと数字の照合
  const notesFile = path.join(NOTES_DIR, `${base}.md`)
  const notes = fs.existsSync(notesFile) ? fs.readFileSync(notesFile, 'utf-8') : null
  if (!notes) {
    add('error', '取材メモ', `取材メモ content/notes/${base}.md がありません（本文の数字と出典を照合できない）`)
  } else {
    const normalized = normalizeNotes(notes)
    // 本文に加えて、タイトル・抜粋の数字も照合する（検索結果に出るのはこちら）
    const decimals = decimalsIn(normalized)
    const text = toHalfWidth(`${meta.title}\n${meta.excerpt}\n${prose}`)
    const tokens = extractNumbers(text).filter((t) => !LEAGUE_CONSTANTS.test(text.slice(t.index)))
    const unmatched: NumberToken[] = []
    for (const t of tokens) {
      if (inNotes(t.value, normalized)) continue
      const source = roundedFrom(t.value, decimals)
      if (source) {
        report.numbers.rounded.push(`${t.value}（メモ ${source}）`)
        continue
      }
      const after = text.slice(t.index + t.value.length, t.index + t.value.length + 2)
      const ratio = /^[0-9]*%|^[0-9]*％/.test(after) ? percentOf(t.value, normalized) : null
      if (ratio) {
        report.numbers.rounded.push(`${t.value}%（メモ ${ratio}）`)
        continue
      }
      const derived = derivedFrom(t, tokens, text, normalized)
      if (derived) {
        report.numbers.derived.push(`${t.value}（${derived}）`)
        continue
      }
      unmatched.push(t)
    }
    report.numbers = { ...report.numbers, total: tokens.length, matched: tokens.length - unmatched.length, unmatched }
    for (const t of unmatched) {
      // 1桁の整数は「2つ」「3年」のような言い回しにも出るので、人が見る（warn）。それ以外は照合できるまで公開しない
      const minor = /^\d$/.test(t.value)
      add(minor ? 'warn' : 'error', '数字の照合', `「${t.value}」が取材メモにありません … ${t.context}`)
    }
    if (!/https?:\/\/|出典|Reference|\.com|nflverse|ESPN|balldontlie|公式|発表|当サイト集計|Lahman|sportsdataverse/i.test(notes)) {
      add('warn', '取材メモ', '取材メモに出典（URL・データ名）が見当たりません。数字ごとに出典を書く')
    }
  }

  // 4. 図
  const notesNorm = notes ? normalizeNotes(notes) : ''
  for (const m of body.matchAll(new RegExp(CHART_BLOCK.source, 'gm'))) {
    report.charts++
    const result = parseChart(m[1])
    if ('error' in result) {
      add('error', '図', `グラフ${report.charts}の形式が崩れています（${result.error}）。サイトでは表示されません`)
      continue
    }
    const { spec } = result
    if (notes) {
      const values = spec.series.flatMap((s) => s.values).map(String)
      // 0 は「0点で終わる攻撃」のような軸の基準にも使うので照合しない
      const missing = values.filter(
        (v) => v !== '0' && !inNotes(v, notesNorm) && !(spec.unit === '%' && percentOf(v, notesNorm)),
      )
      const decimals = decimalsIn(notesNorm)
      const rounded = missing.filter((v) => roundedFrom(v, decimals))
      const absent = missing.filter((v) => !roundedFrom(v, decimals))
      if (absent.length) add('error', '図', `「${spec.title}」に取材メモにない値があります: ${absent.slice(0, 5).join(', ')}`)
      // 図版デスクの決まりでは、図の値は取材メモの表記のまま使う（ライターの記事では自動で外される）
      if (rounded.length) {
        add('warn', '図', `「${spec.title}」の値が取材メモを四捨五入したものです: ${rounded.slice(0, 6).map((v) => `${v}←${roundedFrom(v, decimals)}`).join(', ')}（図はメモの表記に合わせる決まり）`)
      }
    }
    if (!/[、。]|集計|Reference|NBA|NFL|ESPN|nflverse|\.com/.test(spec.source) && spec.source.length < 4) {
      add('warn', '図', `「${spec.title}」の出典が短すぎます: "${spec.source}"`)
    }
  }
  const unclosed = (body.match(/^```chart/gm) ?? []).length - report.charts
  if (unclosed > 0) add('error', '図', '閉じていない ```chart ブロックがあります（JSON がそのまま読者に見えます）')
  for (const m of body.matchAll(new RegExp(VIZ_LINE.source, 'gm'))) {
    report.viz.push(m[1])
    if (!VIZ_CATALOG[m[1]]) add('error', '図', `:::viz ${m[1]} は一覧（lib/viz.ts）にありません。表示されません`)
  }
  if (report.viz.length > 1) add('warn', '図', `:::viz が ${report.viz.length} つあります（1記事に1つまで）`)
  const shops = [...body.matchAll(new RegExp(SHOP_LINE.source, 'gm'))]
  if (shops.length > 1) add('error', '関連商品', `:::shop が ${shops.length} 行あります（1記事に1行まで）`)
  if (/^:::(?!viz |shop )/m.test(body)) add('error', '形式', '一覧にない ::: の行があります（そのまま読者に見えます）')

  // 5. リンク
  const routes = staticRoutes()
  for (const m of body.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const href = m[1]
    if (/^https?:\/\//.test(href)) {
      report.externalLinks.push(href)
      if (href.startsWith('http://')) add('warn', 'リンク', `https でない外部リンク: ${href}`)
      if (/sports-academia\.com/.test(href)) add('warn', 'リンク', `自サイトへの絶対 URL（/articles/... の形にする）: ${href}`)
      continue
    }
    if (!href.startsWith('/')) {
      if (!href.startsWith('#') && !href.startsWith('mailto:')) add('error', 'リンク', `読めないリンク先: ${href}`)
      continue
    }
    report.internalLinks.push(href)
    const [pathname] = href.split(/[?#]/)
    const parts = pathname.split('/').filter(Boolean)
    const head = `/${parts[0] ?? ''}`
    if (head === '/articles') {
      const target = parts[1] ?? ''
      if (target === base) add('warn', 'リンク', `自分自身へのリンク: ${href}`)
      else if (MERGED_ARTICLES[target]) add('error', 'リンク', `統合して非公開にした記事へのリンク: ${href} → /articles/${MERGED_ARTICLES[target]} に直す`)
      else if (ctx.liveSlugs) {
        if (!ctx.liveSlugs.has(target)) {
          add('error', 'リンク', repoArticleSlugs().has(target) ? `まだ公開されていない記事へのリンク: ${href}` : `存在しない記事へのリンク: ${href}`)
        }
      } else if (!repoArticleSlugs().has(target)) {
        add('warn', 'リンク', `リポジトリにない記事へのリンク（本番のサイトマップで未確認）: ${href}`)
      }
    } else if (head === '/teams' && parts[1]) {
      if (!teamSlugs().has(parts[1])) add('error', 'リンク', `存在しないチームページ: ${href}`)
    } else if (head === '/players' && parts[1]) {
      if (!playerSlugs().has(parts[1])) add('error', 'リンク', `存在しない選手ページ: ${href}`)
    } else if (head === '/category' && parts[1]) {
      if (!VALID_CATEGORIES.includes(parts[1])) add('error', 'リンク', `存在しないカテゴリ: ${href}`)
    } else if (head === '/tag') {
      // タグページはタグ名から作られるので形式だけ見る
      if (!parts[1]) add('error', 'リンク', `タグ名のないリンク: ${href}`)
    } else if (!routes.has(head)) {
      add('error', 'リンク', `サイトにないページへのリンク: ${href}`)
    }
  }

  return report
}

/** 本番のサイトマップから、公開中の記事の slug を読む */
export async function fetchLiveSlugs(siteUrl: string): Promise<Set<string> | null> {
  try {
    const res = await fetch(`${siteUrl.replace(/\/$/, '')}/sitemap.xml`, { signal: AbortSignal.timeout(20_000) })
    if (!res.ok) return null
    const xml = await res.text()
    const slugs = [...xml.matchAll(/<loc>[^<]*\/articles\/([^<\/]+)<\/loc>/g)].map((m) => decodeURIComponent(m[1]).trim())
    return slugs.length ? new Set(slugs) : null
  } catch {
    return null
  }
}
