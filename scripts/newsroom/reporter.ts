/**
 * 📰 記者: 取材データから企画候補を作り、GitHub Issue として提出する
 *
 * 入力: data/nba-latest.json, data/standings.json（fetch-nba-data.ts が作成）
 * 出力: Issue（ラベル「企画:候補」）× (DAILY_ARTICLE_COUNT + 2) 件程度
 */
import * as fs from 'fs'
import * as path from 'path'
import type { NBALatestData } from '../fetch-nba-data'
import {
  MODEL,
  fetchRecentArticles,
  formatLeaders,
  isEarlySeason,
  loadStandings,
  logUsageSummary,
  resultText,
  selectThemes,
} from '../auto-generate'
import type { StandingsData } from '../auto-generate'
import {
  DAILY_ARTICLE_COUNT,
  LABELS,
  allPublishedTitles,
  appendSummary,
  callJson,
  createIssue,
  describeRecent,
  ensureLabels,
  ghJson,
  loadPersona,
  todayJST,
} from './_lib'
import { SearchRow, fetchAnalytics, fetchSearchRows } from './analytics'

import { MarginsData, comebackAtLeast, comebackTable } from '../../lib/comeback'
import { Late3File, Rate, late3Summary, pct as late3Pct } from '../../lib/late3'
import { ATTEMPT_BINS, PCT_BINS, TeamThreesFile, cellAt, threesTable } from '../../lib/threes'
import { TeamSeason, correlation, perGame, teamSeasons, threePct, winPct } from '../../lib/team-threes'
import { DIST_LABELS, FatigueCell, FatigueFile, GAME_LABELS, STINT_LABELS, diffOf, fatigueTable, rateOf } from '../../lib/fatigue'
import { AbsenceCell, MIN_BINS, PlayerGamesFile, REST_BINS, absenceTable, absentPct, expectedPct, longPct } from '../../lib/absence'
import { CupFile, KIND_LABEL, MarginFile, PlayerGamesFileLite, cupComparison, mean, se as cupSe } from '../../lib/cup'
import { NflSeasonFile, nflDiscoveryLines } from '../../lib/nfl'

const CATEGORIES = ['player_analysis', 'team_analysis', 'tactics', 'data', 'nfl'] as const

type Pitch = {
  kind: 'news' | 'evergreen'
  title: string
  category: (typeof CATEGORIES)[number]
  focus: string
  hypothesis: string
  test: string
  answer: string
  why_now: string
  writer_brief: string
  facts: string[]
  hee: boolean
  /** 検索型の企画なら、狙う検索語（人が Google に打つ言葉）。それ以外は空文字 */
  search_query: string
}

const PITCH_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['pitches'],
  properties: {
    pitches: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'title', 'category', 'focus', 'hypothesis', 'test', 'answer', 'why_now', 'writer_brief', 'facts', 'hee', 'search_query'],
        properties: {
          kind: {
            type: 'string',
            enum: ['news', 'evergreen'],
            description: 'news = 昨夜の試合など今日の出来事が起点 / evergreen = 時間がたっても読まれるデータ・歴史・解説',
          },
          title: { type: 'string', description: '仮タイトル（30〜40字）' },
          category: { type: 'string', enum: [...CATEGORIES] },
          focus: { type: 'string', description: '中心となるチーム名または選手名（日本語）' },
          hypothesis: {
            type: 'string',
            description: '検証する仮説（1〜2文）。多くのファンが信じている通念や、素直に予想される答え（例:「プレーオフは最後まで接戦が多い」）',
          },
          test: {
            type: 'string',
            description: '仮説の確かめ方（1〜2文）。何と何を、どの数字で比べるか。取材データのどの行で確かめられるか',
          },
          answer: {
            type: 'string',
            description:
              '記事の答え（1〜2文）。仮説を検証すると取材データから何が言えるか。記事の筋はこの一文で決まる（例:「勝率では東西首位も西の3強も互角。ただし首位対決では、得点を分散したスパーズが上回った」）',
          },
          why_now: { type: 'string', description: '今日出す理由（1〜2文）' },
          writer_brief: { type: 'string', description: 'ライターへの具体的な指示（3〜5文）' },
          facts: {
            type: 'array',
            items: { type: 'string' },
            description: '根拠に使う取材データの行。取材データから一字一句そのまま写すこと',
          },
          hee: {
            type: 'boolean',
            description: '「へー！」枠の企画なら true（データの発見1つを図で見せる短い記事・1,200〜1,800字になる）',
          },
          search_query: {
            type: 'string',
            description:
              '検索型の企画なら、狙う検索語（人が Google に打つ言葉。例:「NBA サラリーキャップ いつから」「NBA プレーイン 仕組み」）。検索型でなければ空文字',
          },
        },
      },
    },
  },
}

/**
 * 発見データ: 図版の集計（data/viz/）から、「へー！」の種になる事実を1行ずつ作る。
 * 試合経過を全試合ぶん自分たちで数えた数字なので、他のメディアにない切り口になる。
 * 値はここで計算して丸める（記者・ライターは行をそのまま引用する）
 */
function buildDiscoverySheet(): string[] {
  const read = <T,>(name: string): T | null => {
    const file = path.resolve('data', 'viz', name)
    return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf-8')) as T) : null
  }
  const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : '-')
  const lines: string[] = []

  const clock = read<{ season: string; through: string; games: string[]; points: { pt3: number[]; pt2: number[]; ft: number[] } }>('scoring-clock.json')
  if (clock && clock.games.length > 0) {
    const n = clock.games.length
    const { pt2, pt3, ft } = clock.points
    const tot = pt2.map((_, i) => pt2[i] + pt3[i] + ft[i])
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)
    const head = `[発見 時刻 ${clock.season} ${clock.through}まで${n}試合]`
    const all = sum(tot)
    lines.push(`${head} 総得点 ${all}点（3P ${pct(sum(pt3), all)} / 2P ${pct(sum(pt2), all)} / フリースロー ${pct(sum(ft), all)}）`)
    for (let q = 0; q < 4; q++) {
      const seg = tot.slice(q * 48, q * 48 + 48)
      lines.push(`${head} 第${q + 1}Qの得点 1試合あたり ${(sum(seg) / n).toFixed(1)}点 / 最初の15秒 ${seg[0]}点 / 最後の15秒 ${seg[47]}点`)
    }
    const normalBins = [0, 1, 2, 3].flatMap((q) => Array.from({ length: 36 }, (_, i) => q * 48 + 4 + i))
    const normal = sum(normalBins.map((i) => tot[i])) / normalBins.length
    const normal3 = sum(normalBins.map((i) => pt3[i])) / sum(normalBins.map((i) => tot[i]))
    lines.push(`${head} 通常時（各Q 残り11:00〜3:00）の15秒あたりの得点 ${normal.toFixed(1)}点 / うち3Pの割合 ${(normal3 * 100).toFixed(1)}%`)
    const labels = ['残り1:00〜0:45', '残り0:45〜0:30', '残り0:30〜0:15', '残り0:15〜0:00']
    labels.forEach((label, k) => {
      const bins = [0, 1, 2].map((q) => q * 48 + 44 + k)
      const v = sum(bins.map((i) => tot[i])) / 3
      const s3 = sum(bins.map((i) => pt3[i])) / sum(bins.map((i) => tot[i]))
      lines.push(`${head} 第1〜第3Qの${label} 15秒あたり ${v.toFixed(1)}点（通常時比 ${v >= normal ? '+' : ''}${(((v / normal) - 1) * 100).toFixed(1)}%）/ うち3P ${(s3 * 100).toFixed(1)}%`)
    })
    const q4last2 = Array.from({ length: 8 }, (_, i) => 3 * 48 + 40 + i)
    lines.push(`${head} 第4Q残り2分の得点 ${sum(q4last2.map((i) => tot[i]))}点のうちフリースロー ${pct(sum(q4last2.map((i) => ft[i])), sum(q4last2.map((i) => tot[i])))}（試合全体では ${pct(sum(ft), all)}）`)
  }

  const decided = read<{ season: string; through: string; decided: { t: number; ot: boolean; margin: number }[] }>('decided-at.json')
  if (decided && decided.decided.length > 0) {
    const d = decided.decided
    const head = `[発見 決着 ${decided.season} ${decided.through}まで${d.length}試合]`
    const firstHalf = (g: { t: number; ot: boolean }) => !g.ot && g.t < 1440
    const late = (g: { t: number; ot: boolean }) => g.ot || g.t >= 43 * 60
    lines.push(`${head} 勝ったチームが最後にリードを奪った時刻: 前半 ${d.filter(firstHalf).length}試合（${pct(d.filter(firstHalf).length, d.length)}）/ 第4Q残り5分以降・延長 ${d.filter(late).length}試合（${pct(d.filter(late).length, d.length)}）/ 延長 ${d.filter((g) => g.ot).length}試合`)
    lines.push(`${head} 試合開始1分以内にリードを奪い、最後まで一度も譲らなかった試合 ${d.filter((g) => !g.ot && g.t < 60).length}試合`)
    const close = d.filter((g) => g.margin <= 5)
    const blowout = d.filter((g) => g.margin >= 15)
    lines.push(`${head} 最終点差5点以内の試合 ${close.length}試合のうち、第4Q残り5分以降・延長に決着 ${pct(close.filter(late).length, close.length)} / 前半に決着 ${pct(close.filter(firstHalf).length, close.length)}`)
    lines.push(`${head} 最終点差15点以上の試合 ${blowout.length}試合のうち、前半に決着 ${pct(blowout.filter(firstHalf).length, blowout.length)}`)
  }

  const margins = read<MarginsData>('margins.json')
  if (margins && margins.margins.length > 0) {
    const head = `[発見 逆転 ${margins.season} ${margins.through}まで${margins.margins.length}試合]`
    const table = comebackTable(margins)
    for (const left of [12, 6, 3, 1]) {
      const row = table
        .filter((c) => c.left === left && c.n >= 10)
        .map((c) => `${c.hi >= 999 ? `${c.lo}点以上` : `${c.lo}〜${c.hi}点`}差 ${pct(c.won, c.n)}（${c.n}試合中${c.won}）`)
      if (row.length) lines.push(`${head} 第4Q残り${left}分に追っていたチームが勝った割合: ${row.join(' / ')}`)
    }
    for (const [left, deficit] of [[6, 10], [3, 7], [12, 15]] as const) {
      const r = comebackAtLeast(margins, left, deficit)
      lines.push(`${head} 第4Q残り${left}分に${deficit}点差以上を追った${r.n}試合のうち、逆転勝ち ${r.won}試合（${pct(r.won, r.n)}）`)
    }
  }

  // 終盤の3点差（今季と過去のシーズンをまとめて数える。1シーズンでは件数が少ないため）
  const late3Files = ['late-down3.json', 'late-down3-2025-26-regular.json', 'late-down3-2025-26-playoffs.json', 'late-down3-2024-25-regular.json', 'late-down3-2023-24-regular.json']
    .map((f) => read<Late3File>(f))
    .filter((f): f is Late3File => !!f && f.games.length > 0)
  if (late3Files.length > 0) {
    const s = late3Summary(late3Files)
    const head = `[発見 終盤3点差 ${s.seasons[0]}〜${s.seasons[s.seasons.length - 1]} ${s.games}試合・${s.n}回]`
    const r = (x: Rate) => `${late3Pct(x)}%（${x.n}回中${x.ok}回）`
    lines.push(`${head} 第4Q・延長の残り35秒以内に3点差を追うチームがボールを得た場面。「負けなかった」＝そのピリオドで同点にして延長に持ち込んだか、逆転勝ち`)
    for (const b of s.attack) lines.push(`${head} ${b.label}に追う側が最初に3Pを打った: 負けなかった ${r(b.three)} / 最初に2Pを打った: ${r(b.two)}`)
    for (const b of s.defense) lines.push(`${head} ${b.label}に守る側がシュートの前にファウルした: 追う側が負けなかった ${r(b.foul)} / ファウルしなかった: ${r(b.noFoul)}`)
  }

  // チームの3P: 試投数の差 × 成功率の差ごとの勝率（今季と過去のシーズンをまとめて数える）
  const threeFiles = ['team-threes.json', 'team-threes-2025-26-regular.json', 'team-threes-2025-26-playoffs.json', 'team-threes-2024-25-regular.json', 'team-threes-2023-24-regular.json']
    .map((f) => read<TeamThreesFile>(f))
    .filter((f): f is TeamThreesFile => !!f && f.rows.length > 0)
  if (threeFiles.length > 0) {
    const t = threesTable(threeFiles)
    const head = `[発見 3Pの本数と勝敗 ${t.seasons[0]}〜${t.seasons[t.seasons.length - 1]} ${t.games}試合]`
    lines.push(`${head} 3Pを相手より多く打ったチームの勝率 ${pct(t.more.won, t.more.n)}（${t.more.n}チーム・試合）`)
    const sum = (cs: { n: number; won: number }[]) => cs.reduce((a, c) => ({ n: a.n + c.n, won: a.won + c.won }), { n: 0, won: 0 })
    for (let a = 0; a < ATTEMPT_BINS.length; a++) {
      const r = sum(PCT_BINS.map((_, p) => cellAt(t.cells, a, p)))
      lines.push(`${head} 3P試投数が相手と比べて${ATTEMPT_BINS[a].label}チームの勝率 ${pct(r.won, r.n)}（${r.n}チーム・試合）`)
    }
    for (let p = 0; p < PCT_BINS.length; p++) {
      const r = sum(ATTEMPT_BINS.map((_, a) => cellAt(t.cells, a, p)))
      lines.push(`${head} 3P成功率が相手と比べて${PCT_BINS[p].label}チームの勝率 ${pct(r.won, r.n)}（${r.n}チーム・試合）`)
    }
    for (const [a, p] of [[4, 3], [4, 4], [0, 1], [4, 2]] as const) {
      const c = cellAt(t.cells, a, p)
      lines.push(`${head} 3P試投数が相手と比べて${ATTEMPT_BINS[a].label}、成功率が${PCT_BINS[p].label}チームの勝率 ${pct(c.won, c.n)}（${c.n}チーム・試合）`)
    }
  }

  // チームごと（シーズン単位）の3P: 本数・成功率・成功数と勝率の相関
  const teamFiles = ['team-threes.json', 'team-threes-2025-26-regular.json', 'team-threes-2024-25-regular.json', 'team-threes-2023-24-regular.json']
    .map((f) => read<TeamThreesFile>(f))
    .filter((f): f is TeamThreesFile => !!f && f.rows.length > 0)
  const ts = teamSeasons(teamFiles)
  if (ts.length >= 30) {
    const seasons = [...new Set(ts.map((t) => t.season))].sort()
    const head = `[発見 チームの3P ${seasons[0]}〜${seasons[seasons.length - 1]} ${ts.length}チーム・シーズン]`
    const made = (t: TeamSeason) => t.pm / t.g
    const r = (xs: number[], ys: number[]) => correlation(xs, ys).toFixed(2)
    lines.push(`${head} 1試合あたりの3P試投数と勝率の相関 ${r(ts.map(perGame), ts.map(winPct))} / 3P成功率と勝率の相関 ${r(ts.map(threePct), ts.map(winPct))} / 1試合あたりの3P成功数と勝率の相関 ${r(ts.map(made), ts.map(winPct))} / 3P試投数と3P成功率の相関 ${r(ts.map(perGame), ts.map(threePct))}`)
    const cur = ts.filter((t) => t.season === seasons[seasons.length - 1])
    const most = [...cur].sort((a, b) => perGame(b) - perGame(a))[0]
    if (most) lines.push(`${head} 今季（${most.g}試合時点）いちばん3Pを打っているのは ${most.abbr}（1試合 ${perGame(most).toFixed(1)}本、成功率 ${threePct(most).toFixed(1)}%、${most.w}勝${most.g - most.w}敗）`)
  }

  // 疲労とシュート（選手ごとのふだんの成功率と比べた差。今季と過去のシーズンをまとめて数える）
  const fatigueFiles = ['fatigue.json', 'fatigue-2025-26-regular.json', 'fatigue-2024-25-regular.json', 'fatigue-2023-24-regular.json']
    .map((f) => read<FatigueFile>(f))
    .filter((f): f is FatigueFile => !!f && f.games.length > 0)
  if (fatigueFiles.length > 0) {
    const ft = fatigueTable(fatigueFiles)
    const head = `[発見 疲労とシュート ${ft.seasons[0]}〜${ft.seasons[ft.seasons.length - 1]} ${ft.games}試合]`
    const fmt = (c: FatigueCell) => `${rateOf(c).toFixed(1)}%（ふだんとの差 ${diffOf(c) >= 0 ? '+' : ''}${diffOf(c).toFixed(1)}ポイント、${c.n}本）`
    lines.push(`${head} 差＝その選手のそのシーズンのふだんの成功率との差。出場時間は交代の記録から計算。ピリオド終了3秒前以降の3Pと35フィート以上のシュートは除く`)
    for (const d of ['3', 'mid', 'rim'] as const) {
      lines.push(`${head} ${DIST_LABELS[d]}: その試合の出場時間 ` + GAME_LABELS.map((g, i) => `${g} ${fmt(ft.byGame[d][i])}`).join(' / '))
    }
    lines.push(`${head} 3P: 連続出場時間（コートに入ってから） ` + STINT_LABELS.map((g, i) => `${g} ${fmt(ft.byStint['3'][i])}`).join(' / '))
    for (const [g, sIdx] of [[0, 5], [1, 5], [3, 0], [3, 2]] as const) {
      lines.push(`${head} 3P: その試合の出場時間${GAME_LABELS[g]}・連続出場${STINT_LABELS[sIdx]}のとき ${fmt(ft.grid3[g][sIdx])}`)
    }
    // 年齢別（シーズン開始時の年齢。生年月日は data/viz/player-ages.json）
    const dob = read<Record<string, string | null>>('player-ages.json')
    if (dob) {
      const ageAt = (season: string, pid: string) => {
        const d = dob[pid]
        return d ? (Date.parse(`${season.slice(0, 4)}-10-01`) - Date.parse(d)) / (365.25 * 86_400_000) : null
      }
      for (const [lo, hi, label] of [[0, 24, '23歳以下'], [24, 28, '24〜27歳'], [28, 32, '28〜31歳'], [32, 99, '32歳以上']] as const) {
        const t = fatigueTable(fatigueFiles, (season, pid) => {
          const a = ageAt(season, pid)
          return a !== null && a >= lo && a < hi
        })
        lines.push(`${head} 3P・${label}（シーズン開始時）: その試合の出場時間 24〜36分 ${fmt(t.byGame['3'][2])} / 36分以上 ${fmt(t.byGame['3'][3])}`)
      }
    }
  }

  // 出場時間と欠場（次の試合を欠場した割合。ケガ・休養を含む）
  const pgFiles = ['player-games.json', 'player-games-2025-26-regular.json', 'player-games-2024-25-regular.json', 'player-games-2023-24-regular.json']
    .map((f) => read<PlayerGamesFile>(f))
    .filter((f): f is PlayerGamesFile => !!f && f.rows.length > 0)
  if (pgFiles.length > 0) {
    const at = absenceTable(pgFiles)
    const head = `[発見 出場時間と欠場 ${at.seasons[0]}〜${at.seasons[at.seasons.length - 1]} ${at.games}試合]`
    const fmt = (c: AbsenceCell) => `${absentPct(c).toFixed(1)}%（その選手のふだんの欠場率 ${expectedPct(c).toFixed(1)}%、${c.n}回中${c.absent}回。3試合以上続けて欠場 ${longPct(c).toFixed(2)}%）`
    lines.push(`${head} ある試合に出た選手が、チームの次の試合を欠場した割合（ケガ・休養を含む。トレード・長期離脱は除く。出場時間は交代の記録から計算）`)
    MIN_BINS.forEach((b, i) => lines.push(`${head} 前の試合の出場${b.label}: 次の試合を欠場 ${fmt(at.byMin[i])}`))
    REST_BINS.forEach((b, i) => lines.push(`${head} 次の試合が${b.label}（出場24分以上の選手）: 欠場 ${fmt(at.byRest[i])}`))
    for (const [mi, ri] of [[3, 0], [3, 2], [0, 0], [0, 2]] as const) {
      lines.push(`${head} 出場${MIN_BINS[mi].label}で、次の試合が${REST_BINS[ri].label}: 欠場 ${fmt(at.grid[mi][ri])}`)
    }
  }

  // NBA Cup とそれ以外の試合（今季と過去のシーズン）
  const cupSets = ['', '-2025-26-regular', '-2024-25-regular', '-2023-24-regular']
    .map((suf) => ({ cup: read<CupFile>(`cup-games${suf}.json`), margins: read<MarginFile>(`margins${suf}.json`), players: read<PlayerGamesFileLite>(`player-games${suf}.json`) ?? undefined }))
    .filter((x): x is { cup: CupFile; margins: MarginFile; players: PlayerGamesFileLite | undefined } => !!x.cup && !!x.margins && Object.keys(x.cup.cup).length > 0)
  if (cupSets.length > 0) {
    const c = cupComparison(cupSets)
    const head = `[発見 NBA Cup ${c.seasons[0]}〜${c.seasons[c.seasons.length - 1]}]`
    const f = (st: { n: number; sum: number; sq: number }, unit: string) => `${mean(st) >= 0 && unit === '点' ? '+' : ''}${mean(st).toFixed(1)}${unit}（±${cupSe(st).toFixed(1)}、${st.n}試合）`
    for (const k of ['reg', 'group', 'ko'] as const) {
      const g = c.games[k]
      if (g.n === 0) continue
      lines.push(`${head} ${KIND_LABEL[k]} ${g.n}試合: 接戦（最終点差5点以内か延長）${pct(g.close, g.n)} / 20点差以上 ${pct(g.big, g.n)} / 平均の最終点差 ${(g.margin / g.n).toFixed(1)}点`)
      lines.push(`${head} ${KIND_LABEL[k]}: 第4Q開始時に15点以上リードしたチームの、第4Qでの点差の変化 ${f(c.lead15[k], '点')} / 20点以上リードのとき ${f(c.lead20[k], '点')}`)
      lines.push(`${head} ${KIND_LABEL[k]}: 最終点差20点以上で勝ったチームの、出場時間上位5人の平均出場 ${f(c.starters[k], '分')}`)
    }
  }

  // ポゼッション（1回の攻撃）の行方
  type PossData = { season: string; through: string; games: string[]; n: number; outcomes: Record<string, { n: number; pts: number }>; ptsHist: number[]; withOrb: number }
  const poss = read<PossData>('possessions.json')
  if (poss && poss.n > 0) {
    const head = `[発見 ポゼッション ${poss.season} ${poss.through}まで${poss.games.length}試合]`
    const o = poss.outcomes
    const pts = Object.values(o).reduce((s, x) => s + x.pts, 0)
    const name: Record<string, string> = { fg2: '2P成功（アンドワンを含む）', fg3: '3P成功（アンドワンを含む）', ft: 'フリースロー（FGが入らずFTを打った）', miss: 'シュート失敗（相手のリバウンド）', tov: 'ターンオーバー', other: 'その他（ピリオド終了など）' }
    lines.push(`${head} 全${poss.n}ポゼッション（1試合1チームあたり ${(poss.n / poss.games.length / 2).toFixed(1)}回）、1回あたり平均 ${(pts / poss.n).toFixed(2)}点`)
    lines.push(`${head} ポゼッションの終わり方: ` + Object.keys(name).map((k) => `${name[k]} ${pct(o[k].n, poss.n)}（平均${(o[k].pts / Math.max(1, o[k].n)).toFixed(2)}点）`).join(' / '))
    lines.push(`${head} 0点で終わったポゼッション ${pct(poss.ptsHist[0], poss.n)} / 1点 ${pct(poss.ptsHist[1], poss.n)} / 2点 ${pct(poss.ptsHist[2], poss.n)} / 3点 ${pct(poss.ptsHist[3], poss.n)} / 4点以上 ${pct(poss.ptsHist[4], poss.n)}`)
    lines.push(`${head} オフェンスリバウンドを1回以上取ったポゼッション ${pct(poss.withOrb, poss.n)}`)
  }

  // シュート: 今季と、比べるための昨季（レギュラーシーズン・プレーオフ）
  type ShotsData = { season: string; through: string; games: string[]; dist2: [number, number][]; dist3: [number, number][]; grid: Record<string, number[]>; noDistance: number }
  for (const [file, label] of [['shots.json', ''], ['shots-2025-26-early.json', '開幕〜11月29日'], ['shots-2025-26-regular.json', 'レギュラーシーズン'], ['shots-2025-26-playoffs.json', 'プレーオフ']] as const) {
    const shots = read<ShotsData>(file)
    if (!shots || shots.games.length === 0) continue
    const head = label
      ? `[発見 シュート ${shots.season} ${label} ${shots.games.length}試合]`
      : `[発見 シュート ${shots.season} ${shots.through}まで${shots.games.length}試合]`
    const range = (a: [number, number][], lo: number, hi: number) =>
      a.slice(lo, hi + 1).reduce(([n, m], [x, y]) => [n + x, m + y] as [number, number], [0, 0] as [number, number])
    const perShot = (pts: number, n: number, m: number) => (n ? ((pts * m) / n).toFixed(2) : '-')
    for (const [lo, hi] of [[22, 23], [24, 25], [26, 27], [28, 30]] as const) {
      const [n, m] = range(shots.dist3, lo, hi)
      lines.push(`${head} ${lo}〜${hi}${hi === 30 ? '（以上）' : ''}フィートの3P 成功率 ${pct(m, n)}（${n}本中${m}本）`)
    }
    const [mn, mm] = range(shots.dist2, 10, 16)
    const [ln, lm] = range(shots.dist2, 17, 30)
    const [tn, tm] = range(shots.dist3, 0, 30)
    lines.push(`${head} ミドルレンジ（10〜16フィート）の2P 成功率 ${pct(mm, mn)}（${mn}本中${mm}本、1本あたり ${perShot(2, mn, mm)}点）`)
    lines.push(`${head} ロングツー（17フィート以上の2P）成功率 ${pct(lm, ln)}（${ln}本中${lm}本、1本あたり ${perShot(2, ln, lm)}点）`)
    lines.push(`${head} 3P 全体 ${pct(tm, tn)}（${tn}本、1本あたり ${perShot(3, tn, tm)}点）`)
    // シュート全体（フリースローを除く）に占める割合。距離の記載がないシュートも全体に含める
    const all = range(shots.dist2, 0, 30)[0] + tn + (shots.noDistance ?? 0)
    const g = shots.games.length
    lines.push(
      `${head} シュート全体（フリースローを除く ${all}本、1試合あたり両チーム計 ${(all / g).toFixed(1)}本）に占める割合: ` +
        `ロングツー ${pct(ln, all)}（1試合あたり ${(ln / g).toFixed(1)}本） / ミドルレンジ ${pct(mn, all)}（${(mn / g).toFixed(1)}本） / 3P ${pct(tn, all)}（${(tn / g).toFixed(1)}本）`,
    )
    // コーナー3: コートの両端4フィート以内・エンドラインから9フィート以内の3P（マスごとの3P成功数がある集計だけ）
    let cn = 0, cm = 0, an = 0, am = 0
    for (const [key, [, , t3, m3]] of Object.entries(shots.grid)) {
      if (m3 === undefined || !t3) continue
      const [x, y] = key.split(',').map(Number)
      if ((x <= 4 || x >= 46) && y <= 9) { cn += t3; cm += m3 } else { an += t3; am += m3 }
    }
    if (cn > 0) lines.push(`${head} コーナー3の成功率 ${pct(cm, cn)}（${cn}本中${cm}本）/ それ以外の3P ${pct(am, an)}（${an}本中${am}本）`)
  }
  return lines
}

/** 取材データを「1行=1事実」のテキストにする。記者が引用できるのはこの行だけ */
function buildDataSheet(data: NBALatestData, standings: StandingsData | null): string[] {
  const lines: string[] = []
  for (const g of data.games) {
    const leaders = formatLeaders(g.leaders, g.homeTeam, g.awayTeam).replace(/^\n/, ' / ')
    lines.push(`[試合 ${data.date}] ${resultText(g)}（${g.scoreDiff}点差）${leaders}`)
  }
  for (const s of data.topScorers ?? []) {
    // 不明な値（null）は書かない。0 と書くと「0本だった」という誤った事実になる
    const extra = [s.reb != null ? `${s.reb}リバウンド` : '', s.ast != null ? `${s.ast}アシスト` : '']
      .filter(Boolean)
      .join(' ')
    lines.push(`[個人 ${data.date}] ${s.playerName}（${s.team}）${s.pts}得点${extra ? ` ${extra}` : ''}`)
  }
  if (standings) {
    const early = isEarlySeason(standings)
    for (const [conf, teams] of [['東', standings.east], ['西', standings.west]] as const) {
      for (const t of teams) {
        lines.push(
          `[順位 ${standings.season} ${conf}${t.rank}位] ${t.teamCity} ${t.teamName} ${t.wins}勝${t.losses}敗` +
            (early ? '（開幕直後のため参考値）' : `（勝率${t.winPct.toFixed(3)}）`),
        )
      }
    }
  }
  return lines
}

/**
 * ファンの議論メモ（content/fan-questions.json、週1回 fan-questions.ts が作る）。直近10日以内のものだけ使う。
 * 問いの候補として渡すだけで、答えは取材データの行だけで出す（掲示板の主張や数字は使わない）
 */
/**
 * NFL（2026-12〜）: 毎日、NFL の取材データを渡して NFL 企画を1本出してもらう（NBA の企画とは別枠）。
 * 2026-12-06〜07 は火曜・金曜だけだった。NFL_DAY=0 で、その日は NFL 企画を出さない
 */
function isNflDay(): boolean {
  return process.env.NFL_DAY !== '0'
}

function nflSheet(): string[] {
  const dir = path.resolve('data', 'nfl')
  if (!fs.existsSync(dir)) return []
  const files = fs
    .readdirSync(dir)
    .filter((f) => /^season-\d+\.json$/.test(f))
    .sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf-8')) as NflSeasonFile)
  return nflDiscoveryLines(files)
}

function fanQuestionLines(): string[] {
  const file = path.resolve('content', 'fan-questions.json')
  if (!fs.existsSync(file)) return ['（なし）']
  try {
    const { collected, questions } = JSON.parse(fs.readFileSync(file, 'utf-8')) as {
      collected: string
      questions: { question: string; where: string; source_url: string; why_split: string; how_to_answer: string; answerable_now: boolean }[]
    }
    if ((Date.now() - new Date(collected).getTime()) / 86_400_000 > 10) return ['（なし）']
    const usable = questions.filter((q) => q.answerable_now)
    if (usable.length === 0) return ['（なし）']
    return [
      `（${collected} に集めた。問いだけを使い、答えは上の取材データの行だけで出すこと。掲示板の主張・数字・文面は使わない。使った場合は「なぜ今日か」に、どこで議論されていたかとURLを書く）`,
      ...usable.map((q) => `- ${q.question}（${q.where} ${q.source_url}）\n  意見が割れる理由: ${q.why_split}\n  答え方の案: ${q.how_to_answer}`),
    ]
  } catch {
    return ['（なし）']
  }
}

function issueBody(p: Pitch, sheet: Set<string>): string {
  const facts = p.facts.map((f) => f.trim()).filter((f) => sheet.has(f))
  return [
    '> 📰 記者が提出した企画候補です。編集長が審査し、採用されるとライターが執筆します。',
    '',
    `**種類**: ${p.kind === 'evergreen' ? '定番（データ・歴史・解説）' : '速報（今日の出来事）'}${p.hee ? '・「へー！」記事（1,200〜1,800字）' : ''} / **カテゴリ**: \`${p.category}\` / **主役**: ${p.focus}${p.search_query ? ` / **狙う検索語**: 「${p.search_query}」` : ''}`,
    '',
    '## 仮説',
    p.hypothesis,
    '',
    '## 検証の方法',
    p.test,
    '',
    '## 答え（取材データで言える結論）',
    p.answer,
    '',
    '## なぜ今日か',
    p.why_now,
    '',
    '## ライターへの指示',
    p.writer_brief,
    '',
    '## 取材データ',
    facts.length > 0
      ? ['```text', ...facts, '```'].join('\n')
      : '（取材データの引用なし。一般的な分析テーマ）',
    '',
    `<!-- newsroom:category=${p.category} kind=${p.kind}${p.hee ? ' hee=true' : ''}${p.search_query ? ' search=true' : ''} -->`,
  ].join('\n')
}

/** DRY_RUN=1 のときは GitHub を操作せず、企画候補を表示するだけ（ローカル確認用） */
const DRY_RUN = process.env.DRY_RUN === '1'

/**
 * 検索で需要が確かめられた語（Search Console・直近90日）。検索型の企画は、当て推量の検索語ではなくここから選ぶ
 * 1語ごとに表示回数を合計し、いま表示されているページと平均順位を添える。すでに5位以内で取れている語は除く
 * （2026-12 の点検: 90日のクリックの大半は定番記事と「◯◯ 順位」「A 対 B 試合 選手データ」「ダンカン 凄さ」などの語だった）
 */
export function searchDemandLines(rows: SearchRow[], top = 25, minImpressions = 5): string[] {
  const byQuery = new Map<string, { imp: number; posSum: number; page: string; pageImp: number }>()
  for (const r of rows) {
    const q = byQuery.get(r.query) ?? { imp: 0, posSum: 0, page: r.page, pageImp: 0 }
    q.imp += r.impressions
    q.posSum += r.position * r.impressions
    if (r.impressions > q.pageImp) {
      q.page = r.page
      q.pageImp = r.impressions
    }
    byQuery.set(r.query, q)
  }
  return [...byQuery.entries()]
    .map(([query, q]) => ({ query, imp: q.imp, pos: q.posSum / q.imp, page: q.page }))
    .filter((q) => q.imp >= minImpressions && q.pos > 5)
    .sort((a, b) => b.imp - a.imp)
    .slice(0, top)
    .map((q) => `- 「${q.query}」: 表示 ${q.imp} / 平均順位 ${q.pos.toFixed(1)} / いま出ているページ ${q.page}`)
}

export async function run(): Promise<number[]> {
  if (!DRY_RUN) ensureLabels()

  const dataPath = path.resolve('data', 'nba-latest.json')
  const data: NBALatestData = fs.existsSync(dataPath)
    ? JSON.parse(fs.readFileSync(dataPath, 'utf-8'))
    : { date: todayJST(), fetchedAt: '', gamesCount: 0, games: [], topScorers: [], dataSource: 'none' }
  const standings = loadStandings()
  const recent = await fetchRecentArticles()

  // 既存ロジック（ドラマ型・論争型・ローテーション型）の選定結果を「定番企画案」として渡す
  const seeds = await selectThemes(data, standings, [], recent)

  // 進行中の企画・入稿中の記事（重複を避ける）
  const listOpen = (label: string) =>
    DRY_RUN
      ? []
      : ghJson<{ number: number; title: string }[]>([
          'issue', 'list', '--state', 'open', '--label', label, '--json', 'number,title', '--limit', '50',
        ])
  const openPitches = listOpen(LABELS.pitch)
  const openApproved = listOpen(LABELS.approved)
  // 最近不採用になった企画（同じ問いを出し直して、また不採用になるのを防ぐ）
  const recentRejected = DRY_RUN
    ? []
    : ghJson<{ number: number; title: string }[]>([
        'issue', 'list', '--state', 'closed', '--label', LABELS.rejected, '--json', 'number,title', '--limit', '40',
      ])

  // 読者の需要: 直近28日によく読まれた記事と検索クエリ（GA4・Search Console が設定されていれば）
  const analytics = await fetchAnalytics({ days: 28, top: 10 }).catch(() => null)
  const searchDemand = searchDemandLines((await fetchSearchRows(90).catch(() => null))?.rows ?? [])
  const demand = [
    ...(analytics?.ga?.topPages.length
      ? [
          'よく読まれた記事（GA4・直近28日。ボットを除くため、読まれた時間の長い順。非公開の記事は含まない）:',
          ...analytics.ga.topPages.map((p) => `- ${p.title}: 読まれた時間 計${p.engagedSeconds}秒 / ${p.views}PV`),
        ]
      : []),
    ...(analytics?.gsc?.topQueries.length
      ? [
          '検索クエリ（Search Console・直近28日。表示が多いのに順位が低いものは伸びしろ）:',
          ...analytics.gsc.topQueries.map(
            (q) => `- ${q.query}: 表示 ${q.impressions} / クリック ${q.clicks} / 平均順位 ${q.position.toFixed(1)}`,
          ),
        ]
      : []),
  ]

  const nflDay = isNflDay()
  const sheetLines = [...buildDataSheet(data, standings), ...buildDiscoverySheet(), ...(nflDay ? nflSheet() : [])]
  const sheet = new Set(sheetLines)
  // NBA の候補に加えて、NFL の候補を1本（NBA とは別枠で採用される）
  const count = DAILY_ARTICLE_COUNT + 2 + (nflDay ? 1 : 0)

  const user = [
    `今日は ${todayJST()}（日本時間）。企画候補を ${count} 本出してほしい。`,
    nflDay
      ? `候補のうち1本は category: nfl の NFL 企画にする（根拠は [発見 NFL …] の行だけ。NBA の行と混ぜない）。残り ${count - 1} 本は NBA の企画。NFL は NBA とは別枠で毎日1本採用されるので、NBA の本数を減らさない。`
      : 'category: nfl は使わない（今日は NFL 企画を出さない）。',
    '',
    '## 取材データ（引用できるのはこの行だけ）',
    sheetLines.length > 0 ? sheetLines.join('\n') : '（本日は試合データなし）',
    '',
    '## 定番ロジックが選んだ企画案（参考。採用・改良・却下は自由）',
    ...seeds.map((s) => `- ${s.title}: ${s.prompt.replace(/\s+/g, ' ').slice(0, 300)}`),
    '',
    '## 直近14日に掲載した記事（同じ主役・同じ問いは避ける）',
    ...describeRecent(recent),
    '',
    '## 読者の需要（定番企画のヒント）',
    ...(demand.length > 0 ? demand : ['（データなし）']),
    '',
    '## 検索で需要が確かめられた語（Search Console・直近90日。検索型の企画の search_query はここから選ぶ）',
    ...(searchDemand.length > 0 ? searchDemand : ['（データなし）']),
    '',
    '## ファンの意見が割れている問い（今週の議論メモ。企画の「問い」の候補）',
    ...fanQuestionLines(),
    '',
    '## これまでに掲載した記事（すべて。編集長は、同じ問いの記事がすでにあれば新しい企画を不採用にする。数字を新しくしただけの同じ問いも出さない）',
    ...allPublishedTitles().map((t) => `- ${t}`),
    '',
    '## 最近不採用になった企画（同じ問いを出し直さない）',
    ...(recentRejected.length > 0 ? recentRejected.map((i) => `- ${i.title.replace(/^\[企画\]\s*/, '')}`) : ['（なし）']),
    '',
    '## 進行中の企画（重複させない）',
    ...[...openPitches, ...openApproved].map((i) => `- #${i.number} ${i.title}`),
  ].join('\n')

  console.log(`📰 記者: 取材データ ${sheetLines.length} 行 / 定番案 ${seeds.length} 本 / 直近記事 ${recent.length} 本`)

  const { pitches } = await callJson<{ pitches: Pitch[] }>({
    model: MODEL,
    system: loadPersona('reporter'),
    user,
    schema: PITCH_SCHEMA,
    effort: 'medium',
  })

  const created: number[] = []
  if (DRY_RUN) {
    for (const p of pitches.slice(0, count)) console.log(`
=== [企画] ${p.title}
${issueBody(p, sheet)}`)
    logUsageSummary()
    return []
  }
  for (const p of pitches.slice(0, count)) {
    const num = createIssue(`[企画] ${p.title}`, issueBody(p, sheet), [LABELS.pitch])
    created.push(num)
    console.log(`  #${num} ${p.title}`)
  }

  appendSummary(
    ['### 📰 記者: 企画候補', ...pitches.slice(0, count).map((p, i) => `- #${created[i]} ${p.title}`)].join('\n'),
  )
  logUsageSummary()
  return created
}

run().catch((err) => {
  console.error('❌ 記者:', err instanceof Error ? err.message : err)
  process.exit(1)
})
