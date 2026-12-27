/**
 * ⚡ マーケ担当（試合速報）: NBA の試合が終わった直後に、データ1つの短い投稿を SNS に出す
 *
 * 対象（1日 FLASH_DAILY_LIMIT 件まで。既定3件）
 *   1. 日本人選手（八村塁・河村勇輝）が出場した試合: 選手の成績と、第4Qの得点などの数字1つ
 *   2. その日いちばんの試合を1つ: 大逆転・延長・40点以上・トリプルダブル
 *      まだ終わっていない試合があるときは、とくに大きな試合（20点差の逆転・50点・2回以上の延長）だけを先に出す
 *
 * - 数字は ESPN の試合データ（ボックススコアと試合経過）から計算し、決まった型に入れる（AI に書かせない。数字の誤りを避けるため）
 * - 記事のリンクは付けない（速報は X のおすすめ欄に乗ることを優先する）
 * - 投稿した試合は、その日の記録 Issue「[試合速報] YYYY-MM-DD」（ラベル: マーケ:試合速報）に残し、二重に投稿しない
 * - DRY_RUN=1 なら投稿せずに表示だけする。FLASH_DATE=YYYYMMDD（カンマ区切りで複数）で、米国の日付の試合を指定できる（確認用）
 * - このスクリプトを変える PR では、直近7日の試合で DRY_RUN が自動で走る（ESPN は手元の環境から読めないため）
 * - 見続けるとき（FLASH_LOOP=1）は、1回の実行を FLASH_SLICE_MIN 分（既定50分）で区切り、次の実行を自分で起動して引き継ぐ。
 *   1本の長い実行だと、GitHub の実行環境が途中で落ちたとき（2026-12-09 に約3時間で落ちた）に、その日の残りの試合がすべて抜け、ログも消えるため
 *
 * 使い方: npx tsx --tsconfig tsconfig.scripts.json scripts/newsroom/game-flash.ts
 */
import { TEAMS } from '../../lib/teams'
import { PLAYERS } from '../../lib/players'
import { LABELS, SITE_URL, appendSummary, closeOlderIssues, commentIssue, createIssue, ensureLabels, gh, ghJson, todayJST } from './_lib'
import { enabledChannels, xWeightedLength } from './social'

const DRY_RUN = process.env.DRY_RUN === '1'
const DAILY_LIMIT = Math.max(0, parseInt(process.env.FLASH_DAILY_LIMIT || '3', 10) || 0)
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba'
const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'application/json',
}
/** 速報の対象にする日本人選手（ESPN の英語名で照合する） */
const FOCUS_SLUGS = ['rui-hachimura', 'yuki-kawamura']
/** この時間（分）より短い出場は速報しない（数字が小さすぎて、伝えることがないため） */
const MIN_MINUTES = 8

// ─── ESPN ──────────────────────────────────────────────────────────────
type Competitor = {
  id: string
  homeAway: 'home' | 'away'
  winner?: boolean
  score?: string
  team: { id: string; abbreviation: string; displayName: string }
  linescores?: { value?: number; displayValue?: string }[]
}
type Scoreboard = {
  events?: {
    id: string
    season: { type: number }
    status: { type: { completed: boolean; detail?: string; state?: string } }
    competitions: { competitors: Competitor[] }[]
  }[]
}
type BoxAthlete = { athlete: { id: string; displayName: string }; didNotPlay?: boolean; stats: string[] }
type Play = {
  period: { number: number }
  clock: { displayValue: string }
  scoringPlay?: boolean
  scoreValue?: number
  homeScore?: number
  awayScore?: number
  team?: { id?: string }
  participants?: { athlete?: { id?: string } }[]
}
type Summary = {
  boxscore?: {
    players?: {
      team: { id: string; abbreviation: string }
      statistics: { names?: string[]; labels?: string[]; athletes: BoxAthlete[] }[]
    }[]
  }
  header?: { competitions?: { competitors: Competitor[]; status?: { type?: { detail?: string } } }[] }
  plays?: Play[]
}

/** ESPN の1回の読み込みを待つ上限。応答が返らないまま見続けるのが止まらないようにする */
const FETCH_TIMEOUT_MS = 30_000

async function getJson<T>(url: string): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
      if (res.ok) return (await res.json()) as T
      if (attempt >= 3 || res.status === 404) throw new Error(`${res.status} ${url}`)
    } catch (err) {
      // 時間切れ・接続の切断も、3回までは読み直す
      if (attempt >= 3 || (err instanceof Error && err.message.endsWith(url))) throw err
    }
    await new Promise((r) => setTimeout(r, 1000 * attempt))
  }
}

/** "11:42" / "45.3" → 残り秒数 */
function clockSeconds(display: string): number {
  const m = display.match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/)
  return m ? (m[1] ? parseInt(m[1], 10) * 60 : 0) + parseFloat(m[2]) : 0
}

const teamJa = (abbr: string) => TEAMS.find((t) => t.espnAbbr === abbr || t.abbr === abbr)?.short ?? abbr
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]/g, '').trim()
const playerJa = (en: string) => PLAYERS.find((p) => norm(p.en) === norm(en))?.ja ?? en

/** 期間の呼び方（第4Q、延長、2回目の延長） */
const periodJa = (n: number) => (n <= 4 ? `第${n}Q` : n === 5 ? '延長' : `${n - 4}回目の延長`)

// ─── 1試合の集計 ───────────────────────────────────────────────────────
type Line = { id: string; name: string; teamId: string; min: number; pts: number; reb: number; ast: number; fg: string; tp: string; ft: string }
type Game = {
  id: string
  completed: boolean
  overtimes: number
  home: Competitor
  away: Competitor
  winner: Competitor
  loser: Competitor
  lines: Line[]
  plays: Play[]
  /** 勝ったチームが追った最大の点差 */
  maxDeficit: number
  /** 勝ったチームが最後にリードを奪った時（期間・残り時間） */
  decidedAt: { period: number; clock: string } | null
}

function boxLines(summary: Summary): Line[] {
  const lines: Line[] = []
  for (const team of summary.boxscore?.players ?? []) {
    for (const block of team.statistics) {
      const names = (block.names ?? block.labels ?? []).map((n) => n.toUpperCase())
      const at = (a: BoxAthlete, key: string) => a.stats[names.indexOf(key)] ?? ''
      const num = (a: BoxAthlete, key: string) => parseInt(at(a, key), 10) || 0
      for (const a of block.athletes) {
        if (a.didNotPlay || !a.stats?.length) continue
        lines.push({
          id: a.athlete.id,
          name: a.athlete.displayName,
          teamId: team.team.id,
          min: num(a, 'MIN'),
          pts: num(a, 'PTS'),
          reb: num(a, 'REB'),
          ast: num(a, 'AST'),
          fg: at(a, 'FG'),
          tp: at(a, '3PT'),
          ft: at(a, 'FT'),
        })
      }
    }
  }
  return lines
}

async function loadGame(event: NonNullable<Scoreboard['events']>[number]): Promise<Game | null> {
  const comps = event.competitions[0]?.competitors ?? []
  const home = comps.find((c) => c.homeAway === 'home')
  const away = comps.find((c) => c.homeAway === 'away')
  if (!home || !away) return null
  const summary = await getJson<Summary>(`${ESPN}/summary?event=${event.id}`)
  const header = summary.header?.competitions?.[0]?.competitors ?? []
  // ヘッダーの方が、各期間の得点（linescores）が確実に入っている
  const withLines = (c: Competitor) => ({ ...c, ...(header.find((h) => h.team.id === c.team.id) ?? {}) })
  const h = withLines(home)
  const a = withLines(away)
  const homeWon = h.winner ?? Number(h.score) > Number(a.score)
  const winner = homeWon ? h : a
  const loser = homeWon ? a : h
  const plays = summary.plays ?? []

  // 勝ったチームから見た点差の推移
  let maxDeficit = 0
  let decidedAt: Game['decidedAt'] = null
  let prevLead = 0
  for (const p of plays) {
    if (p.homeScore === undefined || p.awayScore === undefined) continue
    const lead = homeWon ? p.homeScore - p.awayScore : p.awayScore - p.homeScore
    maxDeficit = Math.max(maxDeficit, -lead)
    if (lead > 0 && prevLead <= 0) decidedAt = { period: p.period.number, clock: p.clock.displayValue }
    prevLead = lead
  }
  const periods = Math.max(h.linescores?.length ?? 0, ...plays.map((p) => p.period.number), 4)
  return {
    id: event.id,
    completed: event.status.type.completed,
    overtimes: periods - 4,
    home: h,
    away: a,
    winner,
    loser,
    lines: boxLines(summary),
    plays,
    maxDeficit,
    decidedAt,
  }
}

const scoreLine = (g: Game) =>
  `${teamJa(g.winner.team.abbreviation)} ${g.winner.score}-${g.loser.score} ${teamJa(g.loser.team.abbreviation)}` +
  (g.overtimes > 0 ? `（${g.overtimes === 1 ? '延長' : `${g.overtimes}回の延長`}）` : '')

/** 選手のチームを先に書いたスコア（例: クリッパーズ 103-105 ウォリアーズ） */
const scoreLineFrom = (g: Game, team: Competitor) => {
  const opp = team.team.id === g.home.team.id ? g.away : g.home
  return (
    `${teamJa(team.team.abbreviation)} ${team.score}-${opp.score} ${teamJa(opp.team.abbreviation)}` +
    (g.overtimes > 0 ? `（${g.overtimes === 1 ? '延長' : `${g.overtimes}回の延長`}）` : '')
  )
}

/** 期間ごとのチームの得点 */
const teamPeriodPoints = (c: Competitor, period: number) => {
  const v = c.linescores?.[period - 1]
  return v ? Number(v.value ?? v.displayValue ?? 0) : 0
}

// ─── 投稿文 ────────────────────────────────────────────────────────────
/** link: X では返信にチームページへのリンクを置く（1投稿目はリンクなしのまま。おすすめ欄に乗りやすいため） */
type Flash = { key: string; label: string; text: string; link?: { url: string; text: string } }

/**
 * 速報の返信に置く、チームページ（順位・直近10試合・選手の記事）へのリンク
 * 2026-12: 八村の速報は1本1,000回以上表示されるのに、リンクがなくサイトに人が来ていなかったため
 */
function teamLink(abbr: string): Flash['link'] {
  const team = TEAMS.find((t) => t.espnAbbr === abbr || t.abbr === abbr)
  if (!team) return undefined
  const u = new URL(`${SITE_URL}/teams/${team.slug}`)
  u.searchParams.set('utm_source', 'x')
  u.searchParams.set('utm_medium', 'social')
  u.searchParams.set('utm_campaign', 'game_flash')
  return { url: u.toString(), text: `${team.short}の順位と直近10試合の成績` }
}

/** 日本人選手の速報。数字1つは「第4Q以降の得点」「勝負どころの得点」「3P」の順に、当てはまるものを使う */
function playerFlash(g: Game, line: Line, ja: string): Flash {
  const team = g.home.team.id === line.teamId ? g.home : g.away
  const won = team.team.id === g.winner.team.id
  const stat = [`${line.pts}点`, line.reb ? `${line.reb}リバウンド` : '', line.ast >= 2 ? `${line.ast}アシスト` : '']
    .filter(Boolean)
    .join('・')
  const [tpm, tpa] = line.tp.split('-').map((n) => parseInt(n, 10) || 0)

  // その選手の得点（試合経過から）
  const mine = g.plays.filter((p) => p.scoringPlay && p.participants?.[0]?.athlete?.id === line.id)
  const late = mine.filter((p) => p.period.number >= 4).reduce((s, p) => s + (p.scoreValue ?? 0), 0)
  const teamLate = Array.from({ length: g.overtimes + 1 }, (_, i) => teamPeriodPoints(team, 4 + i)).reduce((s, v) => s + v, 0)
  // 第4Q残り5分以降・5点差以内で入れた点
  const clutch = mine
    .filter((p) => p.period.number >= 4 && clockSeconds(p.clock.displayValue) <= 300)
    .filter((p) => Math.abs((p.homeScore ?? 0) - (p.awayScore ?? 0)) <= 5 + (p.scoreValue ?? 0))
    .reduce((s, p) => s + (p.scoreValue ?? 0), 0)
  const lateLabel = g.overtimes > 0 ? '第4Qと延長' : '第4Q'

  let point: string
  if (clutch >= 5) point = `第4Q残り5分・5点差以内の勝負どころで${clutch}点`
  else if (late >= 6 && teamLate > 0) point = `${lateLabel}だけで${late}点。チームの${lateLabel}の得点（${teamLate}点）の${Math.round((late / teamLate) * 100)}%`
  else if (tpa >= 4) point = `3Pは${tpa}本中${tpm}本（${Math.round((tpm / tpa) * 100)}%）`
  else point = `出場${line.min}分、FG ${line.fg}`

  const text = [
    `${ja}、${stat}`,
    `${scoreLineFrom(g, team)}で${won ? '勝利' : '敗戦'}`,
    '',
    point,
    `#NBA #${ja} #${teamJa(team.team.abbreviation)}`,
  ].join('\n')
  return { key: `${g.id}:${line.id}`, label: `${ja}（${scoreLine(g)}）`, text, link: teamLink(team.team.abbreviation) }
}

/** 大きな試合の点数（高いほど大きい）と、その理由 */
function bigness(g: Game): { score: number; reasons: string[]; top: Line | null } {
  const reasons: string[] = []
  let score = 0
  const add = (points: number, reason: string) => {
    score += points
    reasons.push(reason)
  }
  const top = [...g.lines].sort((a, b) => b.pts - a.pts)[0] ?? null
  if (g.maxDeficit >= 15) add(g.maxDeficit >= 20 ? 3 : 2, `${g.maxDeficit}点差の逆転`)
  if (top && top.pts >= 40) add(top.pts >= 50 ? 3 : 2, `${top.pts}点`)
  if (g.overtimes > 0) add(g.overtimes >= 2 ? 3 : 1, g.overtimes >= 2 ? `${g.overtimes}回の延長` : '延長')
  if (g.lines.some((l) => l.pts >= 10 && l.reb >= 10 && l.ast >= 10)) add(1, 'トリプルダブル')
  return { score, reasons, top }
}

function bigGameFlash(g: Game): Flash {
  const { top } = bigness(g)
  const winner = teamJa(g.winner.team.abbreviation)
  const td = g.lines.find((l) => l.pts >= 10 && l.reb >= 10 && l.ast >= 10)
  let head: string
  if (g.maxDeficit >= 15) head = `${winner}が最大${g.maxDeficit}点差をひっくり返して勝利`
  else if (top && top.pts >= 40) head = `${playerJa(top.name)}が${top.pts}点（FG ${top.fg}・3P ${top.tp}）`
  else if (g.overtimes > 0) head = `${winner}が${g.overtimes === 1 ? '延長' : `${g.overtimes}回の延長`}の末に勝利`
  else head = `${playerJa(td!.name)}がトリプルダブル（${td!.pts}点・${td!.reb}リバウンド・${td!.ast}アシスト）`

  const point = g.decidedAt
    ? `${winner}が最後にリードを奪ったのは、${periodJa(g.decidedAt.period)}残り${g.decidedAt.clock}`
    : `${winner}は一度もリードを許さなかった`
  const text = [head, scoreLine(g), '', point, `#NBA #${winner}`].join('\n')
  return { key: `${g.id}:big`, label: `大きな試合（${scoreLine(g)}）`, text, link: teamLink(g.winner.team.abbreviation) }
}

// ─── 記録（その日の Issue） ────────────────────────────────────────────
const TITLE_PREFIX = '[試合速報]'

function todayLog(): { number: number; body: string } | null {
  const title = `${TITLE_PREFIX} ${todayJST()}`
  const found = ghJson<{ number: number; title: string; body: string }[]>([
    'issue', 'list', '--state', 'all', '--label', LABELS.flash, '--search', `"${title}" in:title`, '--json', 'number,title,body', '--limit', '5',
  ]).find((i) => i.title === title)
  return found ?? null
}

/** 投稿した試合の記録は、Issue 本文の `flash:<key>` の行 */
const postedKeys = (body: string) => new Set([...body.matchAll(/flash:(\S+)/g)].map((m) => m[1]))

function usDateYesterdayJST(): string {
  // 日本時間の午前〜午後に終わる試合は、米国の前日の日付の試合
  const d = new Date(Date.now() + 9 * 3600 * 1000 - 24 * 3600 * 1000)
  return d.toISOString().slice(0, 10).replace(/-/g, '')
}

/** 米国 date の試合を見て、速報を出す。その日の試合がすべて終わって、もう見る必要がなければ true */
async function runDate(date: string): Promise<boolean> {
  const board = await getJson<Scoreboard>(`${ESPN}/scoreboard?dates=${date}`)
  const events = (board.events ?? []).filter((e) => e.season.type === 2 || e.season.type === 3)
  const summary = [`## ⚡ 試合速報（米国 ${date} の試合 ${events.length}件）`]
  if (events.length === 0) {
    console.log(`米国 ${date} の試合はありません`)
    return true
  }

  const log = DRY_RUN ? null : todayLog()
  const done = postedKeys(log?.body ?? '')
  let remaining = DAILY_LIMIT - done.size
  console.log(`米国 ${date} の試合 ${events.length}件（終了 ${events.filter((e) => e.status.type.completed).length}件）。今日の残り枠 ${remaining}件`)

  const games: Game[] = []
  for (const e of events.filter((ev) => ev.status.type.completed)) {
    try {
      const g = await loadGame(e)
      if (g) games.push(g)
    } catch (err) {
      console.warn(`  ⚠️  試合 ${e.id} を読めませんでした: ${err instanceof Error ? err.message : err}`)
    }
  }
  const allDone = events.every((e) => e.status.type.completed)

  // 候補: 日本人選手 → 大きな試合
  const flashes: Flash[] = []
  const focus = PLAYERS.filter((p) => FOCUS_SLUGS.includes(p.slug))
  for (const g of games) {
    for (const p of focus) {
      const line = g.lines.find((l) => norm(l.name) === norm(p.en))
      if (!line) continue
      if (line.min < MIN_MINUTES) {
        console.log(`  ${p.ja}: 出場 ${line.min}分のため速報しない`)
        continue
      }
      flashes.push(playerFlash(g, line, p.ja))
    }
  }
  const ranked = games.map((g) => ({ g, ...bigness(g) })).filter((x) => x.score >= 2).sort((a, b) => b.score - a.score)
  for (const x of ranked) console.log(`  大きな試合の候補: ${scoreLine(x.g)} … ${x.reasons.join('・')}（${x.score}点）`)
  const alreadyBig = [...done].some((k) => k.endsWith(':big'))
  const best = ranked[0]
  // まだ試合が残っているときは、とくに大きな試合だけを先に出す（あとでもっと大きな試合が来ることがあるため）
  if (best && !alreadyBig && (allDone || best.score >= 3)) flashes.push(bigGameFlash(best.g))

  const channels = enabledChannels()
  if (channels.length === 0 && !DRY_RUN) {
    console.log('SNS の認証情報が未設定のため、速報はスキップします')
    return true
  }
  let current = log
  for (const f of flashes) {
    if (done.has(f.key)) continue
    if (remaining <= 0) {
      console.log(`  今日の上限（${DAILY_LIMIT}件）に達したため見送り: ${f.label}`)
      continue
    }
    console.log(`\n${DRY_RUN ? '[DRY RUN] ' : ''}${f.label}（X換算 ${xWeightedLength(f.text)}）\n${f.text}`)
    if (f.link) console.log(`  （X の返信）${f.link.text}\n  ${f.link.url}`)
    if (DRY_RUN) {
      summary.push(`### ${f.label}`, '```text', f.text, ...(f.link ? ['---（X の返信）', f.link.text, f.link.url] : []), '```')
      continue
    }
    const urls: string[] = []
    for (const ch of channels) {
      const problem = ch.check(f.text)
      if (problem) {
        console.warn(`  ⚠️  ${ch.name}: ${problem}`)
        continue
      }
      try {
        const url = await ch.post(f.text, { title: '', excerpt: null, url: '', slug: '' }, { aiGenerated: false, replyLink: f.link })
        urls.push(`${ch.name}: ${url}`)
        console.log(`  ✅ ${ch.name}: ${url}`)
      } catch (err) {
        console.warn(`  ❌ ${ch.name}: ${err instanceof Error ? err.message : err}`)
      }
    }
    if (urls.length === 0) continue
    // 記録: 本文に flash:<key> の行を足し、投稿文と URL をコメントに残す
    const entry = `- flash:${f.key} ${f.label}`
    if (!current) {
      ensureLabels()
      const body = [`日本時間 ${todayJST()} の試合速報の記録（自動）。この Issue の \`flash:\` の行で、二重に投稿しないようにしています。`, '', entry].join('\n')
      const num = createIssue(`${TITLE_PREFIX} ${todayJST()}`, body, [LABELS.flash])
      current = { number: num, body }
      closeOlderIssues(TITLE_PREFIX, LABELS.flash, num, '新しい日の記録に移りました（自動）')
    } else {
      current.body = `${current.body}\n${entry}`
      gh(['issue', 'edit', String(current.number), '--body', current.body])
    }
    commentIssue(current.number, [`**${f.label}**`, '', '```text', f.text, '```', '', ...urls.map((u) => `- ${u}`)].join('\n'))
    summary.push(`- ${f.label}: ${urls.join(' / ')}`)
    done.add(f.key)
    remaining--
  }
  if (summary.length > 1 || allDone) {
    if (summary.length === 1) summary.push('- 速報の対象なし')
    appendSummary(summary.join('\n'))
  }
  return allDone
}

/** 同じワークフローを投稿ありで起動する。同時に動くのは1本だけなので、次の実行はこの実行が終わる（または落ちる）まで待つ */
function relayNext(dates: string[]): boolean {
  if (process.env.GITHUB_ACTIONS !== 'true') return false
  const args = ['workflow', 'run', 'newsroom-game-flash.yml', '--ref', process.env.GITHUB_REF_NAME || 'master', '-f', 'dry_run=false']
  if (process.env.FLASH_DATE) args.push('-f', `date=${dates.join(',')}`)
  try {
    gh(args)
    console.log('次の実行を起動しました（この実行が終わったら動きます）')
    return true
  } catch (err) {
    console.warn(`  ⚠️  次の実行を起動できませんでした。この実行で見続けます: ${err instanceof Error ? err.message : err}`)
    return false
  }
}

async function main() {
  // FLASH_DATE はカンマ区切りで複数の日付を指定できる（DRY_RUN での確認用）
  const dates = (process.env.FLASH_DATE || usDateYesterdayJST()).split(',').map((d) => d.trim()).filter(Boolean)
  if (process.env.FLASH_LOOP !== '1' || DRY_RUN) {
    for (const date of dates) await runDate(date)
    return
  }
  // FLASH_LOOP=1: GitHub の定期実行は混んでいると間引かれる（毎時の設定でも1日1〜3回しか動かないことがある）。
  // そのため1回動いたら、その日の試合がすべて終わるか、日本時間 FLASH_UNTIL_JST 時になるまで、10分ごとに見続ける
  const untilHour = parseInt(process.env.FLASH_UNTIL_JST || '17', 10)
  const jstHour = () => new Date(Date.now() + 9 * 3600 * 1000).getUTCHours()
  // 定時実行が何時間も遅れて動いたときに、古い試合の速報を夜に出さない（速報は試合直後にだけ意味がある）
  if (jstHour() >= untilHour || jstHour() < 9) {
    console.log(`日本時間 ${jstHour()} 時。速報を出す時間帯（9〜${untilHour}時）の外なので何もしません`)
    return
  }
  // 1回の実行は FLASH_SLICE_MIN 分で区切り、次の実行に引き継ぐ（次の実行は、この実行が終わるか落ちるまで待つ）。
  // 次の実行を起動できなかったときは、これまでどおり1本で見続ける（GitHub のジョブは6時間で打ち切られるので、その前に自分で終える）
  const sliceMin = Math.max(10, parseInt(process.env.FLASH_SLICE_MIN || '50', 10) || 50)
  const sliceDeadline = Date.now() + sliceMin * 60 * 1000
  const hardDeadline = Date.now() + 340 * 60 * 1000
  let relayed = false
  for (;;) {
    let finished = true
    for (const date of dates) {
      try {
        finished = (await runDate(date)) && finished
      } catch (err) {
        // ESPN の一時的なエラーで、見続けるのをやめない
        console.warn(`  ⚠️  ${err instanceof Error ? err.message : err}`)
        finished = false
      }
    }
    if (finished) {
      console.log('その日の試合はすべて終わりました')
      return
    }
    if (jstHour() >= untilHour) {
      console.log(`日本時間 ${untilHour} 時を過ぎたので終わります`)
      return
    }
    // まだ終わっていない試合があるので、この実行が落ちても続くように、次の実行を先に起動しておく
    if (!relayed) relayed = relayNext(dates)
    if (Date.now() + 10 * 60 * 1000 > (relayed ? sliceDeadline : hardDeadline)) {
      console.log(relayed ? 'この回の持ち時間が終わるので、次の実行に引き継ぎます' : '実行時間の上限が近いので終わります')
      return
    }
    console.log(`（${new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(11, 16)} JST）10分後にもう一度見ます`)
    await new Promise((r) => setTimeout(r, 10 * 60 * 1000))
  }
}

main().catch((err) => {
  console.error('❌ 試合速報:', err instanceof Error ? err.message : err)
  process.exit(1)
})
