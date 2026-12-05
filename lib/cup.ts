/**
 * NBA Cup の試合と、それ以外の試合の比べ方（data/viz/cup-games*.json・margins*.json・player-games*.json を試合IDで突き合わせる）。
 * グループステージは得失点差が順位の決め手になるので、「大差でも点を取りにいくか」「主力を下げないか」「接戦が多いか」を見る
 */
export type CupFile = { season: string; games: string[]; cup: Record<string, string> }
export type MarginFile = { season: string; margins: { id: string; m: number[]; w: 1 | -1; ot: boolean }[] }
export type PlayerGamesFileLite = { games: string[]; teamIds: string[][]; rows: [string, string, number][][] }

export type Kind = 'reg' | 'group' | 'ko'

/** 正式な注記だけを Cup の試合とみなす（ESPN の試合の要約文に「NBA Cup」が出てくるものは除く） */
export const CUP_NOTE = /^(NBA Cup|NBA In-Season Tournament)( - (Group Play|Quarterfinals|Semifinals)| Championship)$/
export const KIND_LABEL: Record<Kind, string> = { reg: '通常の試合', group: 'NBA Cup グループステージ', ko: 'NBA Cup ノックアウト' }

type Stat = { n: number; sum: number; sq: number }
const add = (s: Stat, v: number) => {
  s.n++
  s.sum += v
  s.sq += v * v
}
export const mean = (s: Stat) => (s.n ? s.sum / s.n : 0)
export const se = (s: Stat) => (s.n > 1 ? Math.sqrt(Math.max(0, s.sq / s.n - mean(s) ** 2) / s.n) : 0)

export function cupComparison(sets: { cup: CupFile; margins: MarginFile; players?: PlayerGamesFileLite }[]) {
  const z = (): Stat => ({ n: 0, sum: 0, sq: 0 })
  const kinds: Kind[] = ['reg', 'group', 'ko']
  const lead15 = Object.fromEntries(kinds.map((k) => [k, z()])) as Record<Kind, Stat>
  const lead20 = Object.fromEntries(kinds.map((k) => [k, z()])) as Record<Kind, Stat>
  const starters = Object.fromEntries(kinds.map((k) => [k, z()])) as Record<Kind, Stat>
  const games = Object.fromEntries(kinds.map((k) => [k, { n: 0, close: 0, big: 0, margin: 0 }])) as Record<Kind, { n: number; close: number; big: number; margin: number }>
  const seasons = new Set<string>()
  for (const { cup, margins, players } of sets) {
    seasons.add(margins.season)
    const pg = new Map((players?.games ?? []).map((id, i) => [id, { tids: players!.teamIds[i], rows: players!.rows[i] }]))
    for (const g of margins.margins) {
      const raw = cup.cup[g.id]
      const note = raw && CUP_NOTE.test(raw) ? raw : undefined
      const k: Kind = !note ? 'reg' : /group/i.test(note) ? 'group' : 'ko'
      const final = g.m[g.m.length - 1] ?? 0
      games[k].n++
      games[k].margin += Math.abs(final)
      if (Math.abs(final) <= 5 || g.ot) games[k].close++
      if (Math.abs(final) >= 20) games[k].big++
      if (g.m.length >= 49) {
        const v = g.m[36]
        const change = (v > 0 ? 1 : -1) * g.m[48] - Math.abs(v)
        if (Math.abs(v) >= 15) add(lead15[k], change)
        if (Math.abs(v) >= 20) add(lead20[k], change)
      }
      const p = pg.get(g.id)
      if (p && Math.abs(final) >= 20) {
        const winner = g.w === 1 ? p.tids[0] : p.tids[1]
        const mins = p.rows.filter((r) => r[1] === winner).map((r) => r[2]).sort((a, b) => b - a).slice(0, 5)
        if (mins.length === 5) add(starters[k], mins.reduce((a, b) => a + b, 0) / 5)
      }
    }
  }
  return { lead15, lead20, starters, games, seasons: [...seasons].sort() }
}
