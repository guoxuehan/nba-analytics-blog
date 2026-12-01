/**
 * 「3Pを相手より多く打てば勝てるのか」: 試合ごとのチームの3P（data/viz/team-threes*.json）から、
 * 3P試投数の差（自分 − 相手）× 3P成功率の差（ポイント）のマスごとに勝率を数える。
 * 1試合を両チームそれぞれの立場から数える（マスの勝率は、対角の向かいのマスと足して100%になる）
 */
export type TeamThreesFile = { season: string; through: string; games: string[]; rows: number[][] }

export const ATTEMPT_BINS = [
  { lo: -99, hi: -10, label: '10本以上少ない' },
  { lo: -9, hi: -4, label: '4〜9本少ない' },
  { lo: -3, hi: 3, label: 'ほぼ同じ（±3本）' },
  { lo: 4, hi: 9, label: '4〜9本多い' },
  { lo: 10, hi: 99, label: '10本以上多い' },
] as const
/** 成功率の差（ポイント）。lo 以上 hi 未満 */
export const PCT_BINS = [
  { lo: 15, hi: 999, label: '15pt以上高い' },
  { lo: 5, hi: 15, label: '5〜15pt高い' },
  { lo: -5, hi: 5, label: 'ほぼ同じ（±5pt）' },
  { lo: -15, hi: -5, label: '5〜15pt低い' },
  { lo: -999, hi: -15, label: '15pt以上低い' },
] as const

export type ThreesCell = { a: number; p: number; n: number; won: number }

export function threesTable(files: TeamThreesFile[]) {
  const cells: ThreesCell[] = []
  for (let p = 0; p < PCT_BINS.length; p++) for (let a = 0; a < ATTEMPT_BINS.length; a++) cells.push({ a, p, n: 0, won: 0 })
  let teamGames = 0
  let moreN = 0
  let moreWon = 0
  for (const f of files) {
    for (const [ha, hm, aa, am, homeWin] of f.rows) {
      if (!ha || !aa) continue
      for (const [mine, mineM, opp, oppM, won] of [
        [ha, hm, aa, am, homeWin === 1],
        [aa, am, ha, hm, homeWin !== 1],
      ] as [number, number, number, number, boolean][]) {
        const dA = mine - opp
        const dP = (100 * mineM) / mine - (100 * oppM) / opp
        const ai = ATTEMPT_BINS.findIndex((b) => dA >= b.lo && dA <= b.hi)
        const pi = PCT_BINS.findIndex((b) => dP >= b.lo && dP < b.hi)
        const c = cells[pi * ATTEMPT_BINS.length + ai]
        c.n++
        if (won) c.won++
        teamGames++
        if (dA > 0) {
          moreN++
          if (won) moreWon++
        }
      }
    }
  }
  const seasons = [...new Set(files.map((f) => f.season))].sort()
  const games = files.reduce((s, f) => s + f.rows.length, 0)
  return { cells, teamGames, games, seasons, more: { n: moreN, won: moreWon } }
}

export const cellAt = (cells: ThreesCell[], a: number, p: number) => cells[p * ATTEMPT_BINS.length + a]
