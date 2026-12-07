/**
 * 🏈 NFL の全プレー（nflverse の公開データ）を集計して data/nfl/ に保存する
 *
 * 入力: https://github.com/nflverse/nflverse-data/releases/download/pbp/play_by_play_{season}.csv.gz
 * 出力: data/nfl/season-{season}.json（シーズンごとの集計。終わったシーズンは作り直さない）
 *
 * 集計するもの（すべて「二軸」で境目が見えるように）:
 *   - 4thダウン: 残りヤード × フィールドの位置ごとに、ギャンブル・パント・FG の回数と、プレーの価値（EPA・勝率の増減）
 *   - 逆転: 第4Qの残り時間 × 点差ごとに、リードされていたチームが勝った割合
 *   - 2点コンバージョンとキック（PAT）の成功率
 *   - チーム別: 短い4thダウン（残り1〜2ヤード・敵陣）でギャンブルした割合（ヘッドコーチ名つき）
 *   - チーム別（v2）: 勝敗・得失点、攻撃と守備の1プレーあたりの EPA、パスとランの EPA、序盤のダウンのパス率
 *   - QB別（v2）: 1ドロップバックあたりの EPA と CPOE
 *   - FG の距離ごとの成功率（v2）
 *   - 試合ごとの結果と、勝ったチームの最低勝率・最大の点差（v2。大逆転を探す）
 *
 * 使い方: npx tsx scripts/nfl/fetch-nfl.ts [--seasons 2018-2026] [--force]
 */
import * as fs from 'fs'
import * as path from 'path'
import { gunzipSync } from 'zlib'
import {
  COMEBACK_TIMES,
  FG_BINS,
  FIELD_BINS,
  NflSeasonFile,
  YARD_BINS,
  binOf,
  comebackBin,
  currentNflSeason,
  emptyFourthCell,
  emptyTeamStat,
} from '../../lib/nfl'

const OUT_DIR = path.resolve('data', 'nfl')
const URL = (s: number) => `https://github.com/nflverse/nflverse-data/releases/download/pbp/play_by_play_${s}.csv.gz`
const VERSION = 2 // 2: チームの効率・QB・FG の距離・試合結果を足した

// ─── CSV（引用符・改行を含む欄に対応した最小限の読み取り） ─────────────

function* parseCsv(text: string): Generator<string[]> {
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') {
      row.push(field)
      field = ''
    } else if (c === '\n') {
      row.push(field)
      yield row
      row = []
      field = ''
    } else if (c !== '\r') field += c
  }
  if (field || row.length) {
    row.push(field)
    yield row
  }
}

// ─── 1シーズンの集計 ────────────────────────────────────────────

type Play = Record<string, string>

function aggregate(season: number, text: string): NflSeasonFile {
  const out: NflSeasonFile = {
    v: VERSION,
    season,
    through: '',
    games: 0,
    fourth: {},
    comeback: {},
    twoPt: { att: 0, made: 0 },
    xp: { att: 0, made: 0 },
    teams: {},
    teamStats: {},
    qbs: {},
    fgDist: {},
    results: [],
  }
  let header: string[] | null = null
  let game: Play[] = []
  const flushGame = () => {
    if (game.length) addGame(out, game)
    game = []
  }
  for (const cols of parseCsv(text)) {
    if (!header) {
      header = cols
      continue
    }
    if (cols.length !== header.length) continue
    const p: Play = {}
    for (let i = 0; i < header.length; i++) p[header[i]] = cols[i]
    if (game.length && game[0].game_id !== p.game_id) flushGame()
    game.push(p)
  }
  flushGame()
  return out
}

const num = (s: string | undefined) => (s === undefined || s === '' || s === 'NA' ? NaN : Number(s))

function addGame(out: NflSeasonFile, plays: Play[]) {
  const g = plays[0]
  const result = num(g.result) // 最終スコアのホーム − アウェイ
  if (Number.isNaN(result)) return // まだ終わっていない試合
  out.games++
  if (g.game_date > out.through) out.through = g.game_date
  const post = g.season_type === 'POST'

  // 試合結果と、勝ったチームの最も苦しい場面
  const hs = num(g.home_score)
  const as = num(g.away_score)
  if (!Number.isNaN(hs) && !Number.isNaN(as)) {
    const homeWon = hs > as
    let minWp = 1
    let maxDef = 0
    for (const p of plays) {
      const hwp = num(p.home_wp)
      if (!Number.isNaN(hwp)) minWp = Math.min(minWp, homeWon ? hwp : 1 - hwp)
      const d = num(p.total_home_score) - num(p.total_away_score)
      if (!Number.isNaN(d)) maxDef = Math.max(maxDef, homeWon ? -d : d)
    }
    out.results!.push({
      week: num(g.week),
      date: g.game_date,
      post,
      home: g.home_team,
      away: g.away_team,
      hs,
      as,
      winnerMinWp: hs === as ? 0 : Math.round(minWp * 1000) / 1000,
      winnerMaxDeficit: hs === as ? 0 : maxDef,
    })
    // チームの勝敗・得失点（レギュラーシーズン）
    if (!post) {
      for (const [team, pf, pa] of [[g.home_team, hs, as], [g.away_team, as, hs]] as [string, number, number][]) {
        const t = (out.teamStats![team] ??= emptyTeamStat())
        t.g++
        t.pf += pf
        t.pa += pa
        if (pf > pa) t.w++
        else if (pf < pa) t.l++
        else t.t++
      }
    }
  }

  // 逆転: 第4Qの各時点（残り T 秒）の点差。その時点の直前のプレーが終わった後のスコアで見る
  for (const T of COMEBACK_TIMES) {
    let before: Play | undefined
    for (const p of plays) {
      const q = num(p.qtr)
      const gsr = num(p.game_seconds_remaining)
      if (q > 4 || Number.isNaN(gsr)) continue
      if (gsr > T) before = p
      else break
    }
    if (!before) continue
    const diff = num(before.total_home_score) - num(before.total_away_score)
    if (Number.isNaN(diff) || diff === 0) continue
    const key = comebackBin(T, Math.abs(diff))
    if (!key) continue
    const c = (out.comeback[key] ??= { n: 0, win: 0, tie: 0 })
    c.n++
    const trailingHome = diff < 0
    if (result === 0) c.tie++
    else if (trailingHome ? result > 0 : result < 0) c.win++
  }

  for (const p of plays) {
    const type = p.play_type
    // 2点コンバージョンとキック
    if (p.two_point_attempt === '1' && (p.two_point_conv_result === 'success' || p.two_point_conv_result === 'failure')) {
      out.twoPt.att++
      if (p.two_point_conv_result === 'success') out.twoPt.made++
    }
    if (p.extra_point_attempt === '1' && p.extra_point_result && p.extra_point_result !== 'NA') {
      out.xp.att++
      if (p.extra_point_result === 'good') out.xp.made++
    }

    // FG の距離
    if (type === 'field_goal') {
      const dist = num(p.kick_distance)
      const b = binOf(FG_BINS, dist)
      if (b >= 0 && (p.field_goal_result === 'made' || p.field_goal_result === 'missed' || p.field_goal_result === 'blocked')) {
        const c = (out.fgDist![FG_BINS[b].label] ??= { att: 0, made: 0 })
        c.att++
        if (p.field_goal_result === 'made') c.made++
      }
    }

    // チームと QB の効率（レギュラーシーズンのパス・ラン。ペナルティで取り消されたプレーは play_type が no_play なので入らない）
    if (!post && (type === 'pass' || type === 'run')) {
      const e = num(p.epa)
      if (!Number.isNaN(e) && p.posteam && p.defteam) {
        const off = (out.teamStats![p.posteam] ??= emptyTeamStat())
        const def = (out.teamStats![p.defteam] ??= emptyTeamStat())
        off.offN++
        off.offEpa += e
        if (e > 0) off.offSucc++
        def.defN++
        def.defEpa += e
        if (type === 'pass') {
          off.passN++
          off.passEpa += e
        } else {
          off.rushN++
          off.rushEpa += e
        }
        const wpe = num(p.wp)
        const hsr2 = num(p.half_seconds_remaining)
        if ((p.down === '1' || p.down === '2') && wpe >= 0.2 && wpe <= 0.8 && hsr2 > 120) {
          off.earlyN++
          if (type === 'pass') off.earlyPass++
        }
        if (p.qb_dropback === '1') {
          const name = p.passer_player_name || p.rusher_player_name
          const qe = num(p.qb_epa)
          if (name && name !== 'NA' && !Number.isNaN(qe)) {
            const q = (out.qbs![name] ??= { team: p.posteam, db: 0, epa: 0, cpoeSum: 0, cpoeN: 0 })
            q.team = p.posteam
            q.db++
            q.epa += qe
            const cp = num(p.cpoe)
            if (!Number.isNaN(cp)) {
              q.cpoeSum += cp
              q.cpoeN++
            }
          }
        }
      }
    }

    if (p.down !== '4') continue
    if (type !== 'pass' && type !== 'run' && type !== 'punt' && type !== 'field_goal') continue
    const yds = num(p.ydstogo)
    const yl = num(p.yardline_100)
    const wp = num(p.wp)
    const hsr = num(p.half_seconds_remaining)
    const go = type === 'pass' || type === 'run'

    // チーム別: 敵陣で残り1〜2ヤードの4thダウン（レギュラーシーズン、勝敗がまだ決まっていない場面）
    if (!post && yds <= 2 && yl <= 50 && wp >= 0.1 && wp <= 0.9 && hsr > 120) {
      const t = (out.teams[p.posteam] ??= { n: 0, go: 0, conv: 0, coach: '' })
      t.n++
      if (go) {
        t.go++
        if (p.fourth_down_converted === '1' || p.touchdown === '1') t.conv++
      }
      t.coach = p.posteam === p.home_team ? p.home_coach : p.away_coach
    }

    // 4thダウンの表: 勝敗がまだ決まっていない場面（勝率10〜90%、前後半の残り2分より前）
    if (Number.isNaN(wp) || wp < 0.1 || wp > 0.9 || !(hsr > 120)) continue
    const yb = binOf(YARD_BINS, yds)
    const fb = binOf(FIELD_BINS, yl)
    if (yb < 0 || fb < 0) continue
    const key = `${yb}|${fb}`
    const c = (out.fourth[key] ??= emptyFourthCell())
    const epa = num(p.epa)
    const wpa = num(p.wpa)
    if (Number.isNaN(epa) || Number.isNaN(wpa)) continue
    c.n++
    if (go) {
      c.go++
      c.goEpa += epa
      c.goWpa += wpa
      if (p.fourth_down_converted === '1' || p.touchdown === '1') c.goConv++
    } else if (type === 'punt') {
      c.punt++
      c.puntEpa += epa
      c.puntWpa += wpa
    } else {
      c.fg++
      c.fgEpa += epa
      c.fgWpa += wpa
      if (p.field_goal_result === 'made') c.fgMade++
    }
  }
}

// ─── 実行 ───────────────────────────────────────────────────────

function parseSeasons(): number[] {
  const i = process.argv.indexOf('--seasons')
  const cur = currentNflSeason()
  const [a, b] = i > 0 ? process.argv[i + 1].split('-').map(Number) : [2018, cur]
  const out: number[] = []
  for (let s = a; s <= (b ?? a); s++) out.push(s)
  return out
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true })
  const force = process.argv.includes('--force')
  const cur = currentNflSeason()
  for (const season of parseSeasons()) {
    const file = path.join(OUT_DIR, `season-${season}.json`)
    if (!force && season < cur && fs.existsSync(file)) {
      const old = JSON.parse(fs.readFileSync(file, 'utf-8')) as NflSeasonFile
      if (old.v === VERSION) {
        console.log(`  ${season}: 集計済み（${old.games}試合）`)
        continue
      }
    }
    const res = await fetch(URL(season))
    if (!res.ok) {
      console.warn(`  ${season}: 取得できず（${res.status}）`)
      continue
    }
    const text = gunzipSync(Buffer.from(await res.arrayBuffer())).toString('utf-8')
    const agg = aggregate(season, text)
    fs.writeFileSync(file, JSON.stringify(agg, (_k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1000) / 1000 : v)) + '\n')
    console.log(`  ${season}: ${agg.games}試合（${agg.through} まで）`)
  }
}

main().catch((err) => {
  console.error('❌ NFL の集計:', err instanceof Error ? err.message : err)
  process.exit(1)
})
