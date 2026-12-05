/**
 * 🕐 作品型の図のデータ: 今季のレギュラーシーズン全試合の試合経過（play-by-play）から集計する
 *
 * - 出典: ESPN の試合経過データ。cdn.nba.com は GitHub Actions から 403 になるため使わない
 * - 1試合の試合経過を1回だけ読み、図ごとの集計（下の DATASETS）に渡す
 * - 図ごとに「数えた試合」を持ち、まだ数えていない試合だけを足す（毎日の実行で増分更新）
 *
 * 出力:
 *   data/viz/scoring-clock.json  時計図: 全得点を、入った時刻（15秒ごと）で数える（延長戦は除く）
 *   data/viz/decided-at.json     試合はいつ決まるか: 勝ったチームが最後にリードを奪った時刻（試合ごと）
 *   data/viz/margins.json        点差の推移: 各試合の1分ごとの点差（ホーム−アウェイ）と勝者。逆転の確率を出す
 *   data/viz/comeback.json       逆転マップ: margins.json から作る「残り時間 × 点差 → 逆転した割合」の表
 *   data/viz/possessions.json    ポゼッションの行方: 1回の攻撃がどう終わったか（2P・3P・FT・シュート失敗・ターンオーバー）
 *   data/viz/late-down3.json     終盤の3点差: 第4Q・延長の残り35秒以内に3点差を追うチームがボールを得た場面（2点か3点か・ファウルか）
 *   data/viz/team-threes.json    チームの3P: 試合ごとのホーム・アウェイの3P試投数・成功数と勝者
 *   data/viz/fatigue.json        疲労とシュート: 選手の連続出場時間 × その試合の累計出場時間 × 距離ごとの試投・成功（選手別）
 *   data/viz/fatigue-summary.json 疲労とシュートの図用の表（今季と過去3シーズンをまとめたもの）
 *   data/viz/player-games.json   選手の出場時間: 試合ごとの各選手の出場分とチーム、試合日（長く出た次の試合を欠場しやすいか）
 *   data/viz/cup-games.json      NBA Cup の試合: 試合ID → 注記（グループ・ラウンド）
 *   data/viz/shots.json          シュート: 距離ごと・コート上の位置（1フィート四方）ごとの試投数と成功数
 *
 * 使い方: npx tsx scripts/viz/fetch-play-by-play.ts
 *
 * 過去の期間を1回だけ集計する（比較用）: 環境変数で期間と試合の種類を指定する
 *   PBP_FROM=2026-04-15 PBP_TO=2026-06-30 PBP_SEASON_TYPE=3 PBP_SUFFIX=2025-26-playoffs
 *   → data/viz/scoring-clock-2025-26-playoffs.json / decided-at-2025-26-playoffs.json
 *   PBP_SEASON_TYPE: 2 = レギュラーシーズン（既定）、3 = プレーオフ
 */
import * as fs from 'fs'
import * as path from 'path'
import { DEFICITS, LEFT_MINUTES, MarginsData, comebackTable } from '../../lib/comeback'
import { FatigueFile, fatigueTable } from '../../lib/fatigue'

const VIZ_DIR = path.join(process.cwd(), 'data', 'viz')
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba'
const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'application/json',
}

// ─── ESPN ──────────────────────────────────────────────────────────────
type Scoreboard = {
  events?: {
    id: string
    season: { year: number; type: number } // type 2 = レギュラーシーズン
    status: { type: { completed: boolean } }
  }[]
}

export type Play = {
  period: { number: number }
  clock: { displayValue: string } // "11:42" や "45.3"
  scoringPlay?: boolean
  shootingPlay?: boolean
  scoreValue?: number
  homeScore?: number
  awayScore?: number
  text?: string
  type?: { text?: string }
  coordinate?: { x?: number; y?: number }
  team?: { id?: string }
  participants?: { athlete?: { id?: string } }[]
}

async function getJson<T>(url: string): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers: HEADERS })
    if (res.ok) return (await res.json()) as T
    if (attempt >= 3 || res.status === 404) throw new Error(`${res.status} ${url}`)
    await new Promise((r) => setTimeout(r, 1000 * attempt))
  }
}

/** "11:42" / "45.3" → 残り秒数 */
function clockSeconds(display: string): number | null {
  const m = display.match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/)
  return m ? (m[1] ? parseInt(m[1], 10) * 60 : 0) + parseFloat(m[2]) : null
}

/** 試合開始からの経過秒数（延長は1回5分） */
export function elapsedSeconds(p: Play): number | null {
  const left = clockSeconds(p.clock.displayValue)
  if (left === null) return null
  const n = p.period.number
  return n <= 4 ? (n - 1) * 720 + (720 - left) : 2880 + (n - 5) * 300 + (300 - left)
}

// ─── 図ごとの集計 ──────────────────────────────────────────────────────
type Base = { season: string; through: string; games: string[] }

/** 時計図 */
export type ScoringClock = Base & {
  binSeconds: number
  points: { pt3: number[]; pt2: number[]; ft: number[] } // 各区間の得点合計
  otExcluded: number // 除いた延長戦の得点
}

/** 試合はいつ決まるか */
export type DecidedAt = Base & {
  // t: 勝者が最後にリードを奪った時刻（試合開始からの秒数、延長を含む）。margin: 最終点差
  decided: { id: string; t: number; ot: boolean; margin: number }[]
}

/** 試合の両チーム（ESPN の試合情報から。チームの ID は試合経過の team.id と同じ） */
export type GameTeams = { home: { id: string; abbr: string }; away: { id: string; abbr: string }; date: string; cup: string | null } | null

type Dataset<T extends Base> = {
  file: string
  empty: (season: string) => T
  add: (data: T, gameId: string, plays: Play[], teams: GameTeams) => void
  summary: (data: T) => string
  /** 保存済みのデータが今の形式か（形式を変えたときは false を返すと、最初から集計し直す） */
  valid?: (data: T) => boolean
}

const BIN_SEC = 15
const BINS = (48 * 60) / BIN_SEC

const scoringClock: Dataset<ScoringClock> = {
  file: 'scoring-clock.json',
  empty: (season) => {
    const zeros = () => Array<number>(BINS).fill(0)
    return { season, through: '', binSeconds: BIN_SEC, games: [], points: { pt3: zeros(), pt2: zeros(), ft: zeros() }, otExcluded: 0 }
  },
  add: (data, _id, plays) => {
    for (const p of plays) {
      const pts = p.scoringPlay ? p.scoreValue ?? 0 : 0
      if (pts <= 0) continue
      if (p.period.number > 4) {
        data.otExcluded += pts
        continue
      }
      const t = elapsedSeconds(p)
      if (t === null) continue
      const bin = Math.min(BINS - 1, Math.max(0, Math.floor(t / BIN_SEC)))
      const kind = pts === 3 ? 'pt3' : pts === 1 ? 'ft' : 'pt2'
      data.points[kind][bin] += pts
    }
  },
  summary: (d) => {
    const sum = (a: number[]) => a.reduce((s, v) => s + v, 0)
    return `3P ${sum(d.points.pt3)} / 2P ${sum(d.points.pt2)} / FT ${sum(d.points.ft)} / 延長除外 ${d.otExcluded}`
  },
}

const decidedAt: Dataset<DecidedAt> = {
  file: 'decided-at.json',
  empty: (season) => ({ season, through: '', games: [], decided: [] }),
  add: (data, id, plays) => {
    const scored = plays.filter((p) => typeof p.homeScore === 'number' && typeof p.awayScore === 'number')
    const last = scored[scored.length - 1]
    if (!last || last.homeScore === last.awayScore) throw new Error('最終スコアが読めません')
    const sign = last.homeScore! > last.awayScore! ? 1 : -1
    // 勝者がリードしていない（同点・負け越し）状態が最後に終わった瞬間 = 決着の時刻
    let since: number | null = null
    for (const p of scored) {
      const lead = (p.homeScore! - p.awayScore!) * sign
      if (lead <= 0) since = null
      else if (since === null) since = elapsedSeconds(p)
    }
    if (since === null) throw new Error('決着の時刻が読めません')
    data.decided.push({ id, t: Math.round(since), ot: last.period.number > 4, margin: Math.abs(last.homeScore! - last.awayScore!) })
  },
  summary: (d) => {
    const late = d.decided.filter((g) => g.ot || g.t >= 2580).length
    return `第4Q残り5分以降（延長を含む）に決着: ${late}/${d.decided.length}試合`
  },
}

/** 点差の推移（逆転の確率） */
export type Margins = Base & {
  // m: 試合開始から0〜48分の各分の終わり時点の点差（ホーム−アウェイ）。w: 勝者（1 = ホーム、-1 = アウェイ）
  margins: { id: string; m: number[]; w: 1 | -1; ot: boolean }[]
}

const margins: Dataset<Margins> = {
  file: 'margins.json',
  empty: (season) => ({ season, through: '', games: [], margins: [] }),
  add: (data, id, plays) => {
    const scored = plays.filter((p) => typeof p.homeScore === 'number' && typeof p.awayScore === 'number')
    const last = scored[scored.length - 1]
    if (!last || last.homeScore === last.awayScore) throw new Error('最終スコアが読めません')
    const m: number[] = Array(49).fill(0)
    let i = 0
    let cur = 0
    for (let minute = 0; minute <= 48; minute++) {
      // その分の終わり（minute*60 秒）までに起きたプレーの最新の点差
      while (i < scored.length) {
        const t = elapsedSeconds(scored[i])
        if (t === null || t > minute * 60) break
        cur = scored[i].homeScore! - scored[i].awayScore!
        i++
      }
      m[minute] = cur
    }
    data.margins.push({ id, m, w: last.homeScore! > last.awayScore! ? 1 : -1, ot: last.period.number > 4 })
  },
  summary: (d) => {
    const comebacks = d.margins.filter((g) => g.m.some((v, k) => k >= 36 && Math.sign(v) === -g.w && Math.abs(v) >= 10)).length
    return `第4Qに10点以上の差を逆転: ${comebacks}/${d.margins.length}試合`
  },
}

/** シュート（距離・位置ごとの試投と成功） */
export type Shots = Base & {
  // 距離（フィート、プレーの文章から）: dist[d] = [試投, 成功]（30フィート以上は30にまとめる）。3P と 2P を分ける
  dist2: [number, number][]
  dist3: [number, number][]
  // コート上の位置（ESPN の座標を1フィート単位に丸めたもの）: "x,y" → [試投, 成功, うち3P試投, うち3P成功]
  grid: Record<string, [number, number, number, number]>
  // 座標と距離の読み方を確かめるための見本（最初の数本だけ）
  samples: { text: string; type: string; x: number | null; y: number | null; made: boolean; pts: number }[]
  noDistance: number
}

/**
 * 3P かどうか。ESPN の文章は、外れた3Pに「three point」と書かないことがある（「26-foot running jump shot」、ブロックされたシュートなど）。
 * 1. 入ったシュートは得点（3点か）で決める  2. 文章に「three point」「two point」とあればそれに従う
 * 3. 座標があれば位置で決める: ESPN の座標はリングがほぼ (25, 0)。リングから23.75フィートより遠いか、コーナー（横に22フィートより外）なら3P
 * 4. 座標がなければ、文章の距離が24フィート以上なら3P
 */
function isThree(made: boolean, value: number | undefined, text: string, typeText: string, dist: number | null, x: number | null, y: number | null): boolean {
  if (made) return value === 3
  if (/three point|3-pt/i.test(text) || /three point/i.test(typeText)) return true
  if (/two point/i.test(text)) return false
  if (x !== null && y !== null && x >= -3 && y >= -5 && x <= 53 && y <= 100) return Math.abs(x - 25) > 22 || Math.hypot(x - 25, y) > 23.75
  return dist !== null && dist >= 24
}

const shots: Dataset<Shots> = {
  file: 'shots.json',
  empty: (season) => ({
    season, through: '', games: [],
    dist2: Array.from({ length: 31 }, () => [0, 0] as [number, number]),
    dist3: Array.from({ length: 31 }, () => [0, 0] as [number, number]),
    grid: {}, samples: [], noDistance: 0,
  }),
  add: (data, _id, plays) => {
    for (const p of plays) {
      if (!p.shootingPlay) continue
      const typeText = p.type?.text ?? ''
      const text = p.text ?? ''
      if (/free throw/i.test(typeText) || /free throw/i.test(text)) continue
      const made = !!p.scoringPlay
      const x = typeof p.coordinate?.x === 'number' ? p.coordinate.x : null
      const y = typeof p.coordinate?.y === 'number' ? p.coordinate.y : null
      const dm = text.match(/(\d+)-foot/)
      const three = isThree(made, p.scoreValue, text, typeText, dm ? parseInt(dm[1], 10) : null, x, y)
      if (data.samples.length < 40) data.samples.push({ text, type: typeText, x, y, made, pts: p.scoreValue ?? 0 })
      if (dm) {
        const d = Math.min(30, parseInt(dm[1], 10))
        const bucket = three ? data.dist3 : data.dist2
        bucket[d][0]++
        if (made) bucket[d][1]++
      } else {
        data.noDistance++
      }
      // ESPN は座標のないシュートに大きな負の値を入れることがあるので除く（コーナー付近は y が −1 程度になるので残す）
      if (x !== null && y !== null && x >= -3 && y >= -5 && x <= 53 && y <= 100) {
        const key = `${Math.round(x)},${Math.round(y)}`
        const cell = (data.grid[key] ??= [0, 0, 0, 0])
        cell[0]++
        if (made) cell[1]++
        if (three) cell[2]++
        if (three && made) cell[3]++
      }
    }
  },
  summary: (d) => {
    const total = (a: [number, number][]) => a.reduce((s, [n]) => s + n, 0)
    return `2P ${total(d.dist2)}本 / 3P ${total(d.dist3)}本（距離なし ${d.noDistance}本） / 座標のマス ${Object.keys(d.grid).length}`
  },
}

// 図ごとに型は違うが、ここでは共通部分（Base）だけを扱う
/**
 * ポゼッション（1回の攻撃）の行方。ポゼッションは次のどれかで終わる:
 *   フィールドゴール成功（直後のアンドワンのフリースローまで含める）/ ディフェンスリバウンド / ターンオーバー /
 *   フリースローの最後の1本の成功 / ピリオド終了
 * 行方の分け方（優先順）: 2P成功・3P成功 → ターンオーバー → フリースロー（FGが入らずFTを打った）→ シュート失敗 → その他
 * テクニカルファウルのフリースローは、ボールの持ち主と関係ないので数えない
 */
export const POSSESSION_OUTCOMES = ['fg2', 'fg3', 'ft', 'miss', 'tov', 'other'] as const
export type PossessionOutcome = (typeof POSSESSION_OUTCOMES)[number]
export type Possessions = Base & {
  n: number
  outcomes: Record<PossessionOutcome, { n: number; pts: number }>
  /** 得点ごとのポゼッション数（0〜4点以上） */
  ptsHist: number[]
  /** オフェンスリバウンドを1回以上取ったポゼッション */
  withOrb: number
  /** 試合経過の種類ごとの件数（分類を確かめるため） */
  types: Record<string, number>
}

const isFt = (t: string) => /free throw/i.test(t)
const isTechFt = (t: string) => /free throw/i.test(t) && /technical/i.test(t)

export function countPossessions(plays: Play[]): { outcome: PossessionOutcome; pts: number; orb: boolean; log: string[] }[] {
  const out: { outcome: PossessionOutcome; pts: number; orb: boolean; log: string[] }[] = []
  let cur = { pts: 0, fg: 0, ft: false, tov: false, orb: false, shot: false, log: [] as string[] }
  let pendingTeam: string | null = null // 入ったFGのチーム（アンドワンのFTを待っている）
  const close = (endedBy: 'fg' | 'dreb' | 'tov' | 'ft' | 'period') => {
    const empty = cur.pts === 0 && !cur.shot && !cur.tov && !cur.ft
    if (!(endedBy === 'period' && empty)) {
      const outcome: PossessionOutcome =
        cur.fg === 2 ? 'fg2' : cur.fg === 3 ? 'fg3' : cur.tov ? 'tov' : cur.ft ? 'ft' : cur.shot ? 'miss' : 'other'
      out.push({ outcome, pts: cur.pts, orb: cur.orb, log: cur.log })
    }
    cur = { pts: 0, fg: 0, ft: false, tov: false, orb: false, shot: false, log: [] }
    pendingTeam = null
  }
  for (const p of plays) {
    const t = p.type?.text ?? ''
    const text = p.text ?? ''
    const team = p.team?.id ?? ''
    if (isTechFt(t) || isTechFt(text)) continue
    const ft = isFt(t) || isFt(text)
    const fga = !!p.shootingPlay && !ft
    const meaningful = ft || fga || /rebound/i.test(t) || /turnover/i.test(t) || /end (of )?period|end of game/i.test(t) || /jump ball/i.test(t)
    // 入ったFGのあと: 同じチームのFT（アンドワン）なら続ける。ほかの意味のあるプレーなら、その前でポゼッションを閉じる
    if (pendingTeam !== null && meaningful && !(ft && team === pendingTeam)) close('fg')
    if (/end (of )?period|end of game/i.test(t)) {
      close('period')
      continue
    }
    cur.log.push(t)
    if (fga) {
      cur.shot = true
      if (p.scoringPlay) {
        cur.pts += p.scoreValue ?? 0
        cur.fg = (p.scoreValue ?? 2) === 3 ? 3 : 2
        pendingTeam = team
      }
    } else if (ft) {
      cur.ft = true
      if (p.scoringPlay) cur.pts += p.scoreValue ?? 1
      const m = `${t} ${text}`.match(/(\d) of (\d)/)
      const last = !m || m[1] === m[2]
      if (last && p.scoringPlay) close('ft')
    } else if (/offensive rebound/i.test(t)) {
      if (cur.shot || cur.ft) cur.orb = true
    } else if (/defensive rebound/i.test(t)) {
      close('dreb')
    } else if (/turnover/i.test(t)) {
      cur.tov = true
      close('tov')
    }
  }
  if (cur.log.length > 0) close('period')
  return out
}

let possessionLogShown = false
const possessions: Dataset<Possessions> = {
  file: 'possessions.json',
  empty: (season) => ({
    season, through: '', games: [], n: 0,
    outcomes: Object.fromEntries(POSSESSION_OUTCOMES.map((k) => [k, { n: 0, pts: 0 }])) as Possessions['outcomes'],
    ptsHist: [0, 0, 0, 0, 0], withOrb: 0, types: {},
  }),
  add: (data, _id, plays) => {
    for (const p of plays) {
      const t = p.type?.text ?? '(なし)'
      data.types[t] = (data.types[t] ?? 0) + 1
    }
    const list = countPossessions(plays)
    if (!possessionLogShown) {
      possessionLogShown = true
      for (const x of list.slice(0, 25)) console.log(`    ポゼッション見本: ${x.outcome} ${x.pts}点 ${x.orb ? 'OR ' : ''}| ${x.log.join(' → ')}`)
    }
    for (const x of list) {
      data.n++
      data.outcomes[x.outcome].n++
      data.outcomes[x.outcome].pts += x.pts
      data.ptsHist[Math.min(4, x.pts)]++
      if (x.orb) data.withOrb++
    }
  },
  summary: (d) => {
    const g = d.games.length || 1
    const pts = POSSESSION_OUTCOMES.reduce((s, k) => s + d.outcomes[k].pts, 0)
    const share = POSSESSION_OUTCOMES.map((k) => `${k} ${((100 * d.outcomes[k].n) / (d.n || 1)).toFixed(1)}%`).join(' / ')
    const top = Object.entries(d.types).sort((a, b) => b[1] - a[1]).slice(0, 60).map(([k, v]) => `${k}:${v}`).join(', ')
    return `1試合あたり ${(d.n / g / 2).toFixed(1)}ポゼッション（1チーム）・1ポゼッション ${(pts / (d.n || 1)).toFixed(3)}点 / ${share}\n    種類: ${top}`
  },
}

/**
 * 終盤の3点差: 第4Q・延長の残り35秒以内に、3点差を追うチームがボールを得た場面（攻撃の始まり）を1つずつ記録する。
 * 「早く2点を取るか、3点を狙うか」（追う側）と「わざとファウルするか」（守る側）の答えを出すため。
 * - 攻撃の始まり: 相手のFG成功（アンドワンのFTのあと）・相手の最後のFT成功・ディフェンスリバウンド・相手のターンオーバー
 * - first: その攻撃で最初に起きたこと（'3' 3Pを打った / '2' 2Pを打った / 'foul' シュートの前に守る側がファウル / 'tov' ターンオーバー / 'none' 何も起きずに時間切れ）
 * - ok: 追っていた側が、そのピリオドで負けなかった（同点で延長に持ち込んだか、逆転で勝った）
 * - win: 追っていた側が、最終的に試合に勝った
 */
export type Late3Situation = { id: string; p: number; sec: number; first: '3' | '2' | 'foul' | 'tov' | 'none'; ok: boolean; win: boolean }
export type Late3 = Base & { situations: Late3Situation[] }

const LATE3_SECONDS = 35

/** チームの ID とホーム・アウェイの対応を、得点したプレー（ホーム・アウェイどちらの点が増えたか）から割り出す */
export function teamSides(plays: Play[]): { homeId: string; awayId: string } {
  let homeId = ''
  let awayId = ''
  let prevHome = 0
  let prevAway = 0
  for (const p of plays) {
    const h = p.homeScore ?? prevHome
    const a = p.awayScore ?? prevAway
    const id = p.team?.id
    if (id && p.scoringPlay) {
      if (h > prevHome && !homeId) homeId = id
      if (a > prevAway && !awayId) awayId = id
    }
    prevHome = h
    prevAway = a
    if (homeId && awayId) break
  }
  return { homeId, awayId }
}

export function findLate3(gameId: string, plays: Play[]): Late3Situation[] {
  const { homeId, awayId } = teamSides(plays)
  if (!homeId || !awayId || homeId === awayId) return []
  const last = plays[plays.length - 1]
  const finalHome = last?.homeScore ?? 0
  const finalAway = last?.awayScore ?? 0
  const winner = finalHome > finalAway ? homeId : awayId
  const lastPeriod = last?.period.number ?? 4
  const other = (t: string) => (t === homeId ? awayId : homeId)

  const out: Late3Situation[] = []
  let home = 0
  let away = 0
  type Open = Late3Situation & { team: string; sf?: boolean }
  // open: いま記録中の場面（追う側がボールを持った攻撃）
  // pending: FGを決めたチームとそのプレー（アンドワンのFTが続くかを見てから、相手ボールの始まりにする）
  const st: { open: Open | null; pending: { team: string; play: Play } | null } = { open: null, pending: null }
  const finish = () => {
    if (st.open) {
      const { team: _t, sf: _s, ...x } = st.open
      out.push(x)
    }
    st.open = null
  }

  const startPossession = (team: string, at: Play) => {
    finish()
    const left = clockSeconds(at.clock.displayValue)
    if (left === null || at.period.number < 4 || left > LATE3_SECONDS) return
    const diff = team === homeId ? home - away : away - home
    if (diff !== -3) return
    // そのピリオドで負けなかったか: 試合がこのピリオドより先に続いた（同点）か、追う側が勝った
    const ok = lastPeriod > at.period.number || winner === team
    st.open = { id: gameId, p: at.period.number, sec: Math.round(left), first: 'none', ok, win: winner === team, team }
  }

  for (const p of plays) {
    const t = p.type?.text ?? ''
    const text = p.text ?? ''
    const team = p.team?.id ?? ''
    const ft = /free throw/i.test(t) || /free throw/i.test(text)
    const tech = ft && /technical/i.test(`${t} ${text}`)
    const fga = !!p.shootingPlay && !ft

    // FGが入ったあと: 同じチームのFT（アンドワン）なら待つ。シュート・リバウンド・ターンオーバー・ピリオド終了が来たら、
    // FGが入った時点を相手ボールの始まりにする（ファウルや交代・タイムアウトでは決めない）
    if (st.pending && !tech) {
      if (ft && team === st.pending.team) {
        st.pending = null // アンドワン: 最後のFTかリバウンドで決まる
      } else if (fga || ft || /rebound|turnover|end (of )?period|end of game|jump ball/i.test(t)) {
        const { team: scorer, play } = st.pending
        st.pending = null
        startPossession(other(scorer), play)
      }
    }

    // 記録中の場面で、最初に起きたこと
    const o = st.open
    if (o && o.first === 'none' && !tech) {
      if (fga && team === o.team) {
        o.first = isThree(!!p.scoringPlay, p.scoreValue, text, t, null, p.coordinate?.x ?? null, p.coordinate?.y ?? null) ? '3' : '2'
      } else if (/shooting foul/i.test(t) && team === other(o.team)) {
        o.sf = true // シュート中のファウル: 続くFTの本数で 2P か 3P かを決める
      } else if (o.sf && ft && team === o.team) {
        o.first = /of 3/.test(`${t} ${text}`) ? '3' : '2'
      } else if (!o.sf && /foul/i.test(t) && !/offensive|technical/i.test(t) && team === other(o.team)) {
        o.first = 'foul'
      } else if (/turnover/i.test(t) && team === o.team) {
        o.first = 'tov'
      }
    }

    if (p.homeScore !== undefined) home = p.homeScore
    if (p.awayScore !== undefined) away = p.awayScore
    if (tech) continue

    if (/end (of )?period|end of game/i.test(t)) {
      finish()
      continue
    }
    if (fga && p.scoringPlay) {
      st.pending = { team, play: p }
    } else if (ft && p.scoringPlay) {
      const m = `${t} ${text}`.match(/(\d) of (\d)/)
      if (!m || m[1] === m[2]) startPossession(other(team), p)
    } else if (/defensive rebound/i.test(t) && team) {
      startPossession(team, p)
    } else if (/turnover/i.test(t) && team) {
      startPossession(other(team), p)
    }
  }
  finish()
  return out
}

const late3: Dataset<Late3> = {
  file: 'late-down3.json',
  empty: (season) => ({ season, through: '', games: [], situations: [] }),
  add: (data, id, plays) => {
    data.situations.push(...findLate3(id, plays))
  },
  summary: (d) => {
    const s = d.situations
    const by = (f: string) => s.filter((x) => x.first === f)
    const rate = (xs: Late3Situation[]) => (xs.length ? `${((100 * xs.filter((x) => x.ok).length) / xs.length).toFixed(1)}%` : '-')
    return (
      `場面 ${s.length}（そのピリオドで負けなかった割合 ${rate(s)}）: ` +
      ['3', '2', 'foul', 'tov', 'none'].map((f) => `${f} ${by(f).length}件 ${rate(by(f))}`).join(' / ') +
      `\n    見本: ${JSON.stringify(s.slice(0, 8))}`
    )
  },
}

/**
 * チームの3P（試合ごと）: ホーム・アウェイそれぞれの3P試投数と成功数、勝者。
 * 「3Pを相手より多く打てば勝てるのか」を、試投数の差 × 成功率の差で答えるため。
 * games と同じ順に rows: [ホーム3PA, ホーム3PM, アウェイ3PA, アウェイ3PM, ホームが勝ったら1]、teams: [ホームの略称, アウェイの略称] を持つ
 */
export type TeamThrees = Base & { rows: number[][]; teams: string[][] }
const teamThrees: Dataset<TeamThrees> = {
  file: 'team-threes.json',
  empty: (season) => ({ season, through: '', games: [], rows: [], teams: [] }),
  // チーム名（teams）がない古い形式なら集計し直す
  valid: (d) => Array.isArray(d.teams) && d.teams.length === d.rows.length,
  add: (data, _id, plays, game) => {
    const sides = teamSides(plays)
    // ホーム・アウェイは試合情報を優先する（得点から割り出すより確実）
    const homeId = game?.home.id || sides.homeId
    const awayId = game?.away.id || sides.awayId
    if (!homeId || !awayId || homeId === awayId) throw new Error('ホーム・アウェイが分かりません')
    const t = { [homeId]: [0, 0], [awayId]: [0, 0] } as Record<string, number[]>
    for (const p of plays) {
      const typeText = p.type?.text ?? ''
      const text = p.text ?? ''
      if (!p.shootingPlay || /free throw/i.test(typeText) || /free throw/i.test(text)) continue
      const team = p.team?.id ?? ''
      if (!t[team]) continue
      const dm = text.match(/(\d+)-foot/)
      const three = isThree(!!p.scoringPlay, p.scoreValue, text, typeText, dm ? parseInt(dm[1], 10) : null, p.coordinate?.x ?? null, p.coordinate?.y ?? null)
      if (!three) continue
      t[team][0]++
      if (p.scoringPlay) t[team][1]++
    }
    const last = plays[plays.length - 1]
    const homeWin = (last?.homeScore ?? 0) > (last?.awayScore ?? 0) ? 1 : 0
    data.rows.push([t[homeId][0], t[homeId][1], t[awayId][0], t[awayId][1], homeWin])
    data.teams.push([game?.home.abbr ?? '', game?.away.abbr ?? ''])
  },
  summary: (d) => {
    const n = d.rows.length
    const more = d.rows.filter((r) => r[0] !== r[2])
    const moreWins = more.filter((r) => (r[0] > r[2]) === (r[4] === 1)).length
    const pa = d.rows.reduce((s, r) => s + r[0] + r[2], 0)
    return `${n}試合・1チーム平均 ${(pa / Math.max(1, n) / 2).toFixed(1)}本 / 3Pを多く打ったチームの勝率 ${((100 * moreWins) / Math.max(1, more.length)).toFixed(1)}%（${more.length}試合）`
  },
}

/**
 * 疲労とシュート: シュートを打った選手が、コートに入ってから何分たっていたか（連続出場時間）と、
 * その試合で何分出ていたか（累計出場時間）ごとに、距離の帯（ゴール下・ミドル・3P）別の試投数と成功数を数える。
 * 選手ごとに数えるので、あとで「その選手のふだんの成功率と比べて」上下を出せる（長く出る主力ほどうまい、という偏りを除くため）。
 * - 出場時間は交代の記録（「A enters the game for B」）から組み立てる。クォーターの間の休みでは連続出場を区切る
 * - 交代の記録がない選手は、最初にプレーに出てきたクォーターの始めから出ていたとみなす
 * cells: "選手ID|連続の帯|累計の帯|距離" → [試投, 成功]
 */
export const STINT_BINS = [2, 4, 6, 8, 10, Infinity] // 分（未満）
export const GAME_BINS = [12, 24, 36, Infinity] // 分（未満）
export type Fatigue = Base & { v?: number; cells: Record<string, number[]>; subs: number; samples: string[] }

const binOf = (bins: number[], v: number) => bins.findIndex((b) => v < b)

export function fatigueShots(plays: Play[]): { player: string; stint: number; game: number; dist: 'rim' | 'mid' | '3'; made: boolean }[] {
  const out: { player: string; stint: number; game: number; dist: 'rim' | 'mid' | '3'; made: boolean }[] = []
  const onSince = new Map<string, number>() // 選手 → コートに入った時刻（試合開始からの秒）
  const total = new Map<string, number>() // 選手 → それまでの出場秒数（いまの出場分を除く）
  let period = 0
  let periodStart = 0
  const leave = (id: string, at: number) => {
    const since = onSince.get(id)
    if (since === undefined) return
    total.set(id, (total.get(id) ?? 0) + Math.max(0, at - since))
    onSince.delete(id)
  }
  for (const p of plays) {
    const at = elapsedSeconds(p)
    if (at === null) continue
    // 新しいクォーター: 前のクォーターの終わりで全員の出場をいったん締め、休みのあとに続けて出ている扱いにする
    if (p.period.number !== period) {
      const startOf = (n: number) => (n <= 4 ? (n - 1) * 720 : 2880 + (n - 5) * 300)
      const end = period ? startOf(period) + (period <= 4 ? 720 : 300) : 0
      const onCourt = [...onSince.keys()]
      for (const id of onCourt) leave(id, end)
      period = p.period.number
      periodStart = startOf(period)
      for (const id of onCourt) onSince.set(id, periodStart)
    }
    const t = p.type?.text ?? ''
    const ids = (p.participants ?? []).map((x) => x.athlete?.id ?? '').filter(Boolean)
    if (/substitution/i.test(t) && ids.length >= 2) {
      const [enter, exit] = ids
      leave(exit, at)
      if (!onSince.has(enter)) onSince.set(enter, at)
      continue
    }
    // 交代の記録なしにプレーに出てきた選手は、このクォーターの始めから出ていたとみなす
    for (const id of ids) if (!onSince.has(id)) onSince.set(id, periodStart)
    const text = p.text ?? ''
    if (!p.shootingPlay || /free throw/i.test(t) || /free throw/i.test(text) || ids.length === 0) continue
    const shooter = ids[0]
    const since = onSince.get(shooter) ?? periodStart
    const stintMin = (at - since) / 60
    const gameMin = ((total.get(shooter) ?? 0) + (at - since)) / 60
    const dm = text.match(/(\d+)-foot/)
    const d = dm ? parseInt(dm[1], 10) : null
    const three = isThree(!!p.scoringPlay, p.scoreValue, text, t, d, p.coordinate?.x ?? null, p.coordinate?.y ?? null)
    // ピリオド終了間際（残り3秒以内）の3Pと、35フィート以上の超ロングシュートは除く。
    // 長く出続けた選手のシュートはクォーターの終わりに集まるので、ブザー前の「投げ込み」が混ざると疲労の影響を大きく見せてしまう
    const left = clockSeconds(p.clock.displayValue)
    if ((three && left !== null && left <= 3) || (d !== null && d >= 35)) continue
    const rim = !three && (d === null ? /layup|dunk|tip|putback|alley oop|hook/i.test(`${t} ${text}`) : d <= 4)
    out.push({ player: shooter, stint: binOf(STINT_BINS, stintMin), game: binOf(GAME_BINS, gameMin), dist: three ? '3' : rim ? 'rim' : 'mid', made: !!p.scoringPlay })
  }
  return out
}

const fatigue: Dataset<Fatigue> = {
  file: 'fatigue.json',
  empty: (season) => ({ season, through: '', games: [], v: 2, cells: {}, subs: 0, samples: [] }),
  // v2: ブザー前の投げ込みを除いた。古い形式は集計し直す
  valid: (d) => d.v === 2,
  add: (data, _id, plays) => {
    for (const p of plays) {
      const sub = /substitution/i.test(p.type?.text ?? '')
      if (sub) data.subs++
      // 交代とブロックされたシュートで、participants の並び（誰が先か）を確かめるための見本
      if ((sub || / blocks /.test(p.text ?? '')) && data.samples.length < 8) {
        data.samples.push(`${p.text} | ${JSON.stringify((p.participants ?? []).map((x) => x.athlete?.id))}`)
      }
    }
    for (const x of fatigueShots(plays)) {
      const key = `${x.player}|${x.stint}|${x.game}|${x.dist}`
      const c = (data.cells[key] ??= [0, 0])
      c[0]++
      if (x.made) c[1]++
    }
  },
  summary: (d) => {
    const by = new Map<string, number[]>()
    for (const [k, [n, m]] of Object.entries(d.cells)) {
      const [, stint, , dist] = k.split('|')
      const key = `${dist} 連続${stint}`
      const c = by.get(key) ?? [0, 0]
      c[0] += n
      c[1] += m
      by.set(key, c)
    }
    const rows = [...by.entries()].sort().map(([k, [n, m]]) => `${k}: ${((100 * m) / n).toFixed(1)}%（${n}）`)
    return `交代 ${d.subs}回 / マス ${Object.keys(d.cells).length}\n    ${rows.join(' / ')}\n    交代の見本: ${d.samples.join(' ‖ ')}`
  },
}

/**
 * 選手の出場時間（試合ごと）: 交代の記録から組み立てた、各選手のその試合の出場分数とチーム。
 * 「長く出た試合の次の試合を欠場しやすいか」（ケガ・休養の目安）を、出場時間 × 休みの日数で見るため。
 * rows: games と同じ順に、その試合の [選手ID, チームID, 出場分（小数1桁）] の一覧。dates: 試合日
 */
export type PlayerGames = Base & { dates: string[]; teamIds: string[][]; rows: [string, string, number][][] }

export function playerMinutes(plays: Play[]): Map<string, { team: string; sec: number }> {
  const onSince = new Map<string, number>()
  const total = new Map<string, number>()
  const team = new Map<string, string>()
  let period = 0
  let periodStart = 0
  const startOf = (n: number) => (n <= 4 ? (n - 1) * 720 : 2880 + (n - 5) * 300)
  const leave = (id: string, at: number) => {
    const since = onSince.get(id)
    if (since === undefined) return
    total.set(id, (total.get(id) ?? 0) + Math.max(0, at - since))
    onSince.delete(id)
  }
  let lastAt = 0
  for (const p of plays) {
    const at = elapsedSeconds(p)
    if (at === null) continue
    lastAt = Math.max(lastAt, at)
    if (p.period.number !== period) {
      const end = period ? startOf(period) + (period <= 4 ? 720 : 300) : 0
      const onCourt = [...onSince.keys()]
      for (const id of onCourt) leave(id, end)
      period = p.period.number
      periodStart = startOf(period)
      for (const id of onCourt) onSince.set(id, periodStart)
    }
    const t = p.type?.text ?? ''
    const ids = (p.participants ?? []).map((x) => x.athlete?.id ?? '').filter(Boolean)
    const tid = p.team?.id ?? ''
    if (/substitution/i.test(t) && ids.length >= 2) {
      const [enter, exit] = ids
      if (tid) {
        team.set(enter, tid)
        team.set(exit, tid)
      }
      leave(exit, at)
      if (!onSince.has(enter)) onSince.set(enter, at)
      continue
    }
    // プレーの主役（participants の先頭）は、そのプレーのチームの選手
    if (tid && ids[0] && !team.has(ids[0])) team.set(ids[0], tid)
    for (const id of ids) if (!onSince.has(id)) onSince.set(id, periodStart)
  }
  const end = period ? startOf(period) + (period <= 4 ? 720 : 300) : lastAt
  for (const id of [...onSince.keys()]) leave(id, end)
  const out = new Map<string, { team: string; sec: number }>()
  for (const [id, sec] of total) if (team.get(id)) out.set(id, { team: team.get(id)!, sec })
  return out
}

const playerGames: Dataset<PlayerGames> = {
  file: 'player-games.json',
  empty: (season) => ({ season, through: '', games: [], dates: [], teamIds: [], rows: [] }),
  add: (data, _id, plays, game) => {
    if (!game) throw new Error('試合情報がありません')
    const mins = playerMinutes(plays)
    data.dates.push(game.date)
    data.teamIds.push([game.home.id, game.away.id])
    data.rows.push([...mins.entries()].map(([id, v]) => [id, v.team, Math.round(v.sec / 6) / 10] as [string, string, number]))
  },
  summary: (d) => {
    const all = d.rows.flat()
    const avg = all.length ? all.reduce((s, r) => s + r[2], 0) / d.rows.length : 0
    const over40 = all.filter((r) => r[2] >= 40).length
    return `${d.rows.length}試合・1試合あたりの出場分合計 ${avg.toFixed(1)}分（両チーム、本来は約480分）・40分以上出た選手 ${over40}回`
  },
}

/**
 * NBA Cup の試合: 試合ごとに、NBA Cup（旧インシーズン・トーナメント）の試合か（試合情報の注記）と、両チームの略称・日付を持つ。
 * 点差の推移（margins）や選手の出場時間（player-games）と試合IDで突き合わせ、Cup の試合とそれ以外を比べる。
 * cup: 試合ID → 注記（例: "Emirates NBA Cup - East Group A"）。Cup でない試合は入れない
 */
export type CupGames = Base & { v?: number; cup: Record<string, string>; samples: string[] }
const cupGames: Dataset<CupGames> = {
  file: 'cup-games.json',
  empty: (season) => ({ season, through: '', games: [], v: 2, cup: {}, samples: [] }),
  // v2: 日程の注記からも Cup を見分ける。古い形式は集計し直す
  valid: (d) => d.v === 2,
  add: (data, id, _plays, game) => {
    if (game?.cup) {
      data.cup[id] = game.cup
      if (data.samples.length < 5) data.samples.push(`${id} ${game.away.abbr}@${game.home.abbr} ${game.date}: ${game.cup}`)
    }
  },
  summary: (d) => `${d.games.length}試合のうち NBA Cup ${Object.keys(d.cup).length}試合。見本: ${d.samples.join(' ‖ ')}`,
}

const DATASETS = [scoringClock, decidedAt, margins, shots, possessions, late3, teamThrees, fatigue, playerGames, cupGames] as unknown as Dataset<Base>[]

// ─── main ──────────────────────────────────────────────────────────────
const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '')
/** NBA のシーズン表記（2026-27 シーズンは ESPN の year=2027） */
const seasonLabel = (year: number) => `${year - 1}-${String(year).slice(2)}`

async function main() {
  // 既定: 10月1日（今季の開幕前）から今日までの、終了済みのレギュラーシーズン試合を集める
  const now = new Date()
  const startYear = now.getUTCMonth() >= 7 ? now.getUTCFullYear() : now.getUTCFullYear() - 1
  const from = process.env.PBP_FROM ? new Date(`${process.env.PBP_FROM}T00:00:00Z`) : new Date(Date.UTC(startYear, 9, 1))
  const to = process.env.PBP_TO ? new Date(`${process.env.PBP_TO}T00:00:00Z`) : now
  const seasonType = parseInt(process.env.PBP_SEASON_TYPE ?? '2', 10)
  const suffix = process.env.PBP_SUFFIX ? `-${process.env.PBP_SUFFIX}` : ''
  const finished: { id: string; date: string; season: number; cup: string | null }[] = []
  let cupLogged = 0
  for (let d = new Date(from); d <= to && d < now; d.setUTCDate(d.getUTCDate() + 1)) {
    const sb = await getJson<Scoreboard>(`${ESPN}/scoreboard?dates=${ymd(d)}`)
    for (const e of sb.events ?? []) {
      // NBA Cup の試合: 日程の注記（notes の headline など）に「Cup」「In-Season」がある
      const evText = JSON.stringify(e)
      // 正式な注記（「NBA Cup - Group Play」など）だけ。試合の要約文に「NBA Cup」が出てくるものは除く
      const cup = evText.match(/"headline":"((?:NBA Cup|NBA In-Season Tournament)(?: - (?:Group Play|Quarterfinals|Semifinals)| Championship))"/)?.[1] ?? null
      if (cup && cupLogged < 3) {
        cupLogged++
        console.log(`  🏆 Cup の見本: ${e.id} ${cup}`)
      }
      if (e.season.type === seasonType && e.status.type.completed) finished.push({ id: e.id, date: d.toISOString().slice(0, 10), season: e.season.year, cup })
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  if (finished.length === 0) throw new Error('終了済みの試合が見つかりません')
  if (cupLogged === 0) console.log('  🏆 Cup の試合が日程に見つかりません（注記の形が違う可能性）')
  const season = seasonLabel(Math.max(...finished.map((g) => g.season)))

  const state = DATASETS.map((ds) => {
    const file = path.join(VIZ_DIR, ds.file.replace(/\.json$/, `${suffix}.json`))
    let data = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf-8')) as Base) : ds.empty(season)
    if (data.season !== season || (ds.valid && !ds.valid(data))) data = ds.empty(season)
    return { ds, file, data, done: new Set(data.games) }
  })
  const todo = finished.filter((g) => state.some((s) => !s.done.has(g.id)))
  console.log(`🕐 ${season}: 終了済み ${finished.length}試合 / 未集計 ${todo.length}試合`)

  let failed = 0
  for (const g of todo) {
    try {
      type Competitor = { id?: string; homeAway?: string; team?: { id?: string; abbreviation?: string } }
      const summary = await getJson<{ plays?: Play[]; header?: { competitions?: { competitors?: Competitor[] }[] } }>(`${ESPN}/summary?event=${g.id}`)
      const comps = summary.header?.competitions?.[0]?.competitors ?? []
      const side = (h: string) => comps.find((c) => c.homeAway === h)
      const toTeam = (c?: Competitor) => (c ? { id: String(c.team?.id ?? c.id ?? ''), abbr: c.team?.abbreviation ?? '' } : null)
      const home = toTeam(side('home'))
      const away = toTeam(side('away'))
      // NBA Cup（旧インシーズン・トーナメント）の試合か: 試合情報の注記に「NBA Cup」「In-Season Tournament」があるか
      const headerText = JSON.stringify(summary.header ?? {})
      const cup =
        g.cup ??
        headerText.match(/"headline":"((?:NBA Cup|NBA In-Season Tournament)(?: - (?:Group Play|Quarterfinals|Semifinals)| Championship))"/)?.[1] ??
        null
      const teams: GameTeams = home?.id && away?.id ? { home, away, date: g.date, cup } : null
      const plays = summary.plays ?? []
      if (plays.length === 0) throw new Error('試合経過データがありません')
      for (const s of state) {
        if (s.done.has(g.id)) continue
        try {
          s.ds.add(s.data, g.id, plays, teams)
          s.data.games.push(g.id)
          s.done.add(g.id)
          if (g.date > s.data.through) s.data.through = g.date
        } catch (err) {
          console.warn(`  ⚠️  ${g.id}（${s.ds.file}）: ${err instanceof Error ? err.message : err}`)
        }
      }
    } catch (err) {
      failed++
      console.warn(`  ⚠️  ${g.id}: ${err instanceof Error ? err.message : err}`)
    }
    await new Promise((r) => setTimeout(r, 150))
  }

  fs.mkdirSync(VIZ_DIR, { recursive: true })
  for (const s of state) {
    fs.writeFileSync(s.file, JSON.stringify(s.data) + '\n', 'utf-8')
    console.log(`  ${s.ds.file}: ${s.data.games.length}試合（〜${s.data.through}） ${s.ds.summary(s.data)}`)
    const samples = (s.data as Partial<Shots>).samples
    if (samples) for (const x of samples.slice(0, 12)) console.log(`    見本: ${JSON.stringify(x)}`)
  }
  // 逆転マップ用の小さな表（記事ページは試合ごとのデータではなく、この表だけを読む）
  const m = state.find((s) => s.ds === (margins as unknown as Dataset<Base>))
  if (m && !suffix) {
    const d = m.data as unknown as MarginsData
    const table = { season: d.season, through: d.through, games: d.margins.length, left: LEFT_MINUTES, deficits: DEFICITS, cells: comebackTable(d) }
    fs.writeFileSync(path.join(VIZ_DIR, 'comeback.json'), JSON.stringify(table) + '\n', 'utf-8')
    console.log(`  comeback.json: ${table.cells.length}マス`)
  }
  // 疲労とシュートの図用の小さな表（記事ページは選手ごとのデータではなく、この表だけを読む）。過去のシーズンも合わせる
  const fat = state.find((s) => s.ds === (fatigue as unknown as Dataset<Base>))
  if (fat && !suffix) {
    const past = ['fatigue-2025-26-regular.json', 'fatigue-2024-25-regular.json', 'fatigue-2023-24-regular.json']
      .map((f) => path.join(VIZ_DIR, f))
      .filter((f) => fs.existsSync(f))
      .map((f) => JSON.parse(fs.readFileSync(f, 'utf-8')) as FatigueFile)
    const table = fatigueTable([fat.data as unknown as FatigueFile, ...past])
    fs.writeFileSync(path.join(VIZ_DIR, 'fatigue-summary.json'), JSON.stringify(table) + '\n', 'utf-8')
    console.log(`  fatigue-summary.json: ${table.games}試合`)
  }
  if (todo.length > 0 && failed / todo.length > 0.2) {
    throw new Error(`${failed}/${todo.length} 試合の取得に失敗しました`)
  }
}

main().catch((err) => {
  console.error('❌', err instanceof Error ? err.message : err)
  process.exit(1)
})
