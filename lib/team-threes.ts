/**
 * チームごと（シーズン単位）の3P: 1試合あたりの3P試投数・3P成功率・勝率。
 * data/viz/team-threes*.json（試合ごと、両チームの略称つき）から集計する。チームごとの散布図と発見シートで使う
 */
export type TeamThreesFile = { season: string; through: string; games: string[]; rows: number[][]; teams?: string[][] }
export type TeamSeason = { season: string; abbr: string; g: number; w: number; pa: number; pm: number }

export function teamSeasons(files: TeamThreesFile[]): TeamSeason[] {
  const map = new Map<string, TeamSeason>()
  for (const f of files) {
    if (!f.teams || f.teams.length !== f.rows.length) continue
    f.rows.forEach(([ha, hm, aa, am, homeWin], i) => {
      const [home, away] = f.teams![i]
      for (const [abbr, pa, pm, won] of [
        [home, ha, hm, homeWin === 1],
        [away, aa, am, homeWin !== 1],
      ] as [string, number, number, boolean][]) {
        if (!abbr) continue
        const key = `${f.season}:${abbr}`
        const t = map.get(key) ?? { season: f.season, abbr, g: 0, w: 0, pa: 0, pm: 0 }
        t.g++
        if (won) t.w++
        t.pa += pa
        t.pm += pm
        map.set(key, t)
      }
    })
  }
  return [...map.values()].filter((t) => t.g >= 10)
}

export const perGame = (t: TeamSeason) => t.pa / t.g
export const threePct = (t: TeamSeason) => (t.pa ? (100 * t.pm) / t.pa : 0)
export const winPct = (t: TeamSeason) => (100 * t.w) / t.g

/** 相関係数（ピアソン） */
export function correlation(xs: number[], ys: number[]): number {
  const n = xs.length
  if (n < 3) return 0
  const mx = xs.reduce((a, b) => a + b, 0) / n
  const my = ys.reduce((a, b) => a + b, 0) / n
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my)
    sxx += (xs[i] - mx) ** 2
    syy += (ys[i] - my) ** 2
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0
}
