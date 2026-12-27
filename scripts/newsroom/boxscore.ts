/**
 * 📋 試合の選手データ（ボックススコア）を、記事の最後に表で付ける
 *
 * Search Console（2026-12 の点検、直近90日）で「ペイサーズ 対 シクサーズ 試合 選手データ」のような検索語が約330回表示されていた
 * （Google の試合の枠から出てくる検索語）。試合の記事は11位前後に出るのに、選手の成績の表がないためクリックされていなかった。
 *
 * - 数字は ESPN の試合データからそのまま表にする（AI に書かせない）
 * - 同じ表を取材メモにも付ける（公開前チェックは、本文の数字が取材メモにあるかを確かめるため）
 * - 見出しは「◯◯ 対 ◯◯ 試合の選手データ」。文字数・読了時間の計算からは外す（lib/chart.ts の stripCharts）
 *
 * ライター（writer.ts）から: 速報の企画で、取材データの [試合 YYYY-MM-DD] の行があれば、最初の試合の表を付ける
 * 手動で（すでにある記事に付ける）:
 *   SLUG=<記事のslug> GAME_DATE=2026-11-15 GAME_TEAMS=ペイサーズ,76ers npx tsx --tsconfig tsconfig.scripts.json scripts/newsroom/boxscore.ts
 *   DRY_RUN=1 なら表を表示するだけ
 */
import * as fs from 'fs'
import * as path from 'path'
import { PLAYERS } from '../../lib/players'
import { TEAMS, type Team } from '../../lib/teams'

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba'
const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'application/json',
}

type Competitor = { homeAway: 'home' | 'away'; score?: string; team: { id: string; abbreviation: string } }
type Scoreboard = { events?: { id: string; status: { type: { completed: boolean } }; competitions: { competitors: Competitor[] }[] }[] }
type BoxAthlete = { athlete: { displayName: string }; starter?: boolean; didNotPlay?: boolean; stats: string[] }
type Summary = {
  boxscore?: {
    players?: { team: { id: string; abbreviation: string }; statistics: { names?: string[]; labels?: string[]; athletes: BoxAthlete[] }[] }[]
  }
}

async function getJson<T>(url: string): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(30_000) })
      if (res.ok) return (await res.json()) as T
      if (attempt >= 3 || res.status === 404) throw new Error(`${res.status} ${url}`)
    } catch (err) {
      if (attempt >= 3 || (err instanceof Error && err.message.endsWith(url))) throw err
    }
    await new Promise((r) => setTimeout(r, 1000 * attempt))
  }
}

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z ]/g, '').trim()
const playerJa = (en: string) => PLAYERS.find((p) => norm(p.en) === norm(en))?.ja ?? en
const teamOf = (abbr: string) => TEAMS.find((t) => t.espnAbbr === abbr || t.abbr === abbr)

/** 文の中に出てくるチーム（正式名・呼び名・別名）を、出てくる順に */
export function teamsIn(text: string): Team[] {
  const found: { team: Team; at: number }[] = []
  for (const team of TEAMS) {
    const at = Math.min(
      ...[team.ja, team.short, ...(team.aliases ?? [])].map((n) => text.indexOf(n)).filter((i) => i >= 0),
    )
    if (Number.isFinite(at)) found.push({ team, at })
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.team)
}

/** 取材データの最初の [試合 YYYY-MM-DD] 行から、日付と2チームを取り出す */
export function firstGameLine(text: string): { date: string; teams: Team[] } | null {
  for (const m of text.matchAll(/\[試合 (\d{4}-\d{2}-\d{2})\]([^\n]*)/g)) {
    const teams = teamsIn(m[2])
    if (teams.length >= 2) return { date: m[1], teams: teams.slice(0, 2) }
  }
  return null
}

const shiftDate = (date: string, days: number) =>
  new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

/** 日付（日本と米国で1日ずれるので前後も見る）と2チームから、終わった試合の ESPN の id を探す */
export async function findGame(date: string, teams: Team[]): Promise<{ id: string; date: string; home: Competitor; away: Competitor } | null> {
  const want = new Set(teams.map((t) => t.espnAbbr))
  for (const d of [date, shiftDate(date, -1), shiftDate(date, 1)]) {
    const sb = await getJson<Scoreboard>(`${ESPN}/scoreboard?dates=${d.replace(/-/g, '')}`)
    for (const e of sb.events ?? []) {
      const comps = e.competitions[0]?.competitors ?? []
      if (!e.status.type.completed || comps.length !== 2 || !comps.every((c) => want.has(c.team.abbreviation))) continue
      const home = comps.find((c) => c.homeAway === 'home')!
      const away = comps.find((c) => c.homeAway === 'away')!
      return { id: e.id, date: d, home, away }
    }
  }
  return null
}

/** 「フィラデルフィア・76ers（ホーム）がインディアナ・ペイサーズ（アウェイ）に131対124で勝利」 */
function result(home: Team, h: Competitor, away: Team, a: Competitor): string {
  const hs = Number(h.score)
  const aws = Number(a.score)
  const [w, ws, l, ls] = hs > aws ? [`${home.ja}（ホーム）`, hs, `${away.ja}（アウェイ）`, aws] : [`${away.ja}（アウェイ）`, aws, `${home.ja}（ホーム）`, hs]
  return `${w}が${l}に${ws}対${ls}で勝利`
}

export type BoxScore = { heading: string; markdown: string }

/** 「◯◯ 対 ◯◯ 試合の選手データ」の節（見出し・一文・チームごとの表） */
export async function boxScoreSection(game: { id: string; date: string; home: Competitor; away: Competitor }): Promise<BoxScore | null> {
  const summary = await getJson<Summary>(`${ESPN}/summary?event=${game.id}`)
  const home = teamOf(game.home.team.abbreviation)
  const away = teamOf(game.away.team.abbreviation)
  if (!home || !away || !summary.boxscore?.players?.length) return null
  const [y, m, d] = game.date.split('-').map(Number)
  const heading = `${away.short} 対 ${home.short} 試合の選手データ`
  const out = [
    `## ${heading}`,
    '',
    `${y}年${m}月${d}日（現地）、${result(home, game.home, away, game.away)}。出場した選手の成績（ESPN の記録）。`,
  ]
  // アウェイ → ホームの順
  const order = [game.away.team.id, game.home.team.id]
  const teams = [...summary.boxscore.players].sort((a, b) => order.indexOf(a.team.id) - order.indexOf(b.team.id))
  for (const t of teams) {
    const team = teamOf(t.team.abbreviation)
    out.push('', `### ${team?.ja ?? t.team.abbreviation}`, '', '| 選手 | 出場（分） | 得点 | リバウンド | アシスト | FG | 3P | FT |', '|---|---|---|---|---|---|---|---|')
    for (const block of t.statistics) {
      const names = (block.names ?? block.labels ?? []).map((n) => n.toUpperCase())
      const at = (a: BoxAthlete, key: string) => a.stats[names.indexOf(key)] ?? '-'
      // 先発を先に、そのあと出場時間の長い順
      const played = block.athletes
        .filter((a) => !a.didNotPlay && a.stats?.length)
        .sort((a, b) => Number(!!b.starter) - Number(!!a.starter) || (parseInt(at(b, 'MIN'), 10) || 0) - (parseInt(at(a, 'MIN'), 10) || 0))
      for (const a of played) {
        const name = `${playerJa(a.athlete.displayName)}${a.starter ? '（先発）' : ''}`
        out.push(`| ${name} | ${at(a, 'MIN')} | ${at(a, 'PTS')} | ${at(a, 'REB')} | ${at(a, 'AST')} | ${at(a, 'FG')} | ${at(a, '3PT')} | ${at(a, 'FT')} |`)
      }
    }
  }
  out.push('', 'FG・3P・FT は「成功-試投」。')
  return { heading, markdown: out.join('\n') }
}

/** 本文の最後に節を足す（同じ見出しの節がすでにあれば足さない） */
export function appendSection(body: string, section: BoxScore): string {
  if (body.includes(`## ${section.heading}`)) return body
  return `${body.trimEnd()}\n\n${section.markdown}\n`
}

/** 取材メモの最後に、同じ表を「取材データ」として足す */
export function appendNotes(notes: string, section: BoxScore): string {
  if (notes.includes(`## 取材データ: ${section.heading}`)) return notes
  return `${notes.trimEnd()}\n\n## 取材データ: ${section.heading}（ESPN）\n${section.markdown.split('\n').slice(2).join('\n')}\n`
}

// ─── 手動で、すでにある記事に付ける ───────────────────────────────
async function main() {
  const slug = process.env.SLUG
  const date = process.env.GAME_DATE
  const teams = (process.env.GAME_TEAMS ?? '').split(',').map((s) => teamsIn(s.trim())[0]).filter(Boolean)
  if (!slug || !date || teams.length !== 2) throw new Error('SLUG・GAME_DATE・GAME_TEAMS（2チーム）を指定してください')
  const game = await findGame(date, teams)
  if (!game) throw new Error(`${date} の ${teams.map((t) => t.short).join('対')} の試合が見つかりません`)
  const section = await boxScoreSection(game)
  if (!section) throw new Error('ボックススコアが取れませんでした')
  if (process.env.DRY_RUN === '1') {
    console.log(section.markdown)
    return
  }
  const articlePath = path.join('content', 'articles', `${slug}.md`)
  const notesPath = path.join('content', 'notes', `${slug}.md`)
  fs.writeFileSync(articlePath, appendSection(fs.readFileSync(articlePath, 'utf-8'), section), 'utf-8')
  if (fs.existsSync(notesPath)) fs.writeFileSync(notesPath, appendNotes(fs.readFileSync(notesPath, 'utf-8'), section), 'utf-8')
  console.log(`📋 ${slug} に「${section.heading}」を付けました`)
}

if (process.argv[1]?.endsWith('boxscore.ts')) {
  main().catch((err) => {
    console.error('❌', err instanceof Error ? err.message : err)
    process.exit(1)
  })
}
