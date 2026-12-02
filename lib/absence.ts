/**
 * 出場時間と欠場（data/viz/player-games*.json）: ある試合で10分以上出た選手が、チームの次の試合を欠場した割合を、
 * その試合の出場時間 × 次の試合までの休み（連戦・1日・2日以上）ごとに数える。
 * - 欠場は「ケガ・休養を含む」。トレード・長期離脱・放出を除くため、10試合以内に同じチームで戻ってきた場合だけ数える
 * - 3試合以上続けて欠場した割合も出す（ケガに近い目安）
 * - 比べる基準: その選手のそのシーズンのふだんの欠場率（主力ほど休養が多い、などの偏りを除くため）
 */
export type PlayerGamesFile = { season: string; games: string[]; dates: string[]; teamIds: string[][]; rows: [string, string, number][][] }

export const MIN_BINS = [
  { lo: 24, hi: 30, label: '24〜30分' },
  { lo: 30, hi: 36, label: '30〜36分' },
  { lo: 36, hi: 40, label: '36〜40分' },
  { lo: 40, hi: 999, label: '40分以上' },
] as const
export const REST_BINS = [
  { lo: 0, hi: 0, label: '翌日（連戦）' },
  { lo: 1, hi: 1, label: '中1日' },
  { lo: 2, hi: 999, label: '中2日以上' },
] as const

export type AbsenceCell = { n: number; absent: number; long: number; expected: number }

export function absenceTable(files: PlayerGamesFile[]) {
  type Rec = { season: string; pid: string; m: number; rest: number; absent: boolean; long: boolean }
  const recs: Rec[] = []
  for (const f of files) {
    const sched = new Map<string, { date: string; players: Map<string, number> }[]>()
    f.rows.forEach((rows, i) => {
      for (const t of f.teamIds[i] ?? []) {
        const players = new Map(rows.filter((r) => r[1] === t).map((r) => [r[0], r[2]] as [string, number]))
        const list = sched.get(t) ?? []
        list.push({ date: f.dates[i], players })
        sched.set(t, list)
      }
    })
    for (const games of sched.values()) {
      games.sort((a, b) => a.date.localeCompare(b.date))
      for (let i = 0; i + 11 < games.length; i++) {
        const { date, players } = games[i]
        const next = games[i + 1]
        const rest = Math.round((Date.parse(next.date) - Date.parse(date)) / 86_400_000) - 1
        for (const [pid, m] of players) {
          if (m < 10) continue
          const absent = !next.players.has(pid)
          const back = games.slice(i + 2, i + 12).some((g) => g.players.has(pid))
          if (absent && !back) continue // トレード・長期離脱・放出は数えない
          const long = absent && games.slice(i + 1, i + 4).every((g) => !g.players.has(pid))
          recs.push({ season: f.season, pid, m, rest, absent, long })
        }
      }
    }
  }
  // 選手ごと（シーズンごと）のふだんの欠場率
  const base = new Map<string, number[]>()
  for (const r of recs) {
    const b = base.get(`${r.season}|${r.pid}`) ?? [0, 0]
    b[0]++
    if (r.absent) b[1]++
    base.set(`${r.season}|${r.pid}`, b)
  }
  const empty = (): AbsenceCell => ({ n: 0, absent: 0, long: 0, expected: 0 })
  const grid = MIN_BINS.map(() => REST_BINS.map(empty))
  const byMin = MIN_BINS.map(empty)
  const byRest = REST_BINS.map(empty)
  for (const r of recs) {
    const mi = MIN_BINS.findIndex((b) => r.m >= b.lo && r.m < b.hi)
    const ri = REST_BINS.findIndex((b) => r.rest >= b.lo && r.rest <= b.hi)
    if (mi < 0 || ri < 0) continue
    const [n, k] = base.get(`${r.season}|${r.pid}`)!
    const exp = n > 1 ? (k - (r.absent ? 1 : 0)) / (n - 1) : 0
    for (const c of [grid[mi][ri], byMin[mi], byRest[ri]]) {
      c.n++
      if (r.absent) c.absent++
      if (r.long) c.long++
      c.expected += exp
    }
  }
  const seasons = [...new Set(files.map((f) => f.season))].sort()
  const games = files.reduce((s, f) => s + f.rows.length, 0)
  return { grid, byMin, byRest, seasons, games, n: recs.length }
}

export const absentPct = (c: AbsenceCell) => (c.n ? (100 * c.absent) / c.n : 0)
export const longPct = (c: AbsenceCell) => (c.n ? (100 * c.long) / c.n : 0)
export const expectedPct = (c: AbsenceCell) => (c.n ? (100 * c.expected) / c.n : 0)
