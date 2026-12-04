/**
 * 疲労とシュート（data/viz/fatigue*.json）: 選手の連続出場時間・その試合の累計出場時間ごとに、
 * 「その選手のふだんの成功率と比べて」どれだけ上下したか（ポイント）を、距離の帯（ゴール下・ミドル・3P）別に出す。
 * 長く出続けるのは主力でシュートがうまい、という偏りを除くため、選手ごとの期待値（ふだんの成功率 × 試投）と比べる
 */
export type FatigueFile = { season: string; through: string; games: string[]; cells: Record<string, number[]> }
export type Dist = 'rim' | 'mid' | '3'

export const STINT_LABELS = ['0〜2分', '2〜4分', '4〜6分', '6〜8分', '8〜10分', '10分以上']
export const GAME_LABELS = ['0〜12分', '12〜24分', '24〜36分', '36分以上']
export const DIST_LABELS: Record<Dist, string> = { rim: 'ゴール下', mid: 'ミドル', '3': '3P' }

export type FatigueCell = { n: number; made: number; expected: number }
/** 成功率（%）とふだんとの差（ポイント） */
export const rateOf = (c: FatigueCell) => (c.n ? (100 * c.made) / c.n : 0)
export const diffOf = (c: FatigueCell) => (c.n ? (100 * (c.made - c.expected)) / c.n : 0)

/** include: 数える選手を絞る（シーズン・選手ID ごと。年齢別の分析など） */
export function fatigueTable(files: FatigueFile[], include?: (season: string, player: string) => boolean) {
  // 選手 × 距離（シーズンごと）のふだんの成功率
  const base = new Map<string, number[]>()
  type Row = { key: string; stint: number; game: number; dist: Dist; n: number; m: number }
  const rows: Row[] = []
  for (const f of files) {
    for (const [k, [n, m]] of Object.entries(f.cells)) {
      const [player, stint, game, dist] = k.split('|')
      if (include && !include(f.season, player)) continue
      const bk = `${f.season}|${player}|${dist}`
      const b = base.get(bk) ?? [0, 0]
      b[0] += n
      b[1] += m
      base.set(bk, b)
      rows.push({ key: bk, stint: Number(stint), game: Number(game), dist: dist as Dist, n, m })
    }
  }
  const empty = (): FatigueCell => ({ n: 0, made: 0, expected: 0 })
  const byStint: Record<Dist, FatigueCell[]> = { rim: STINT_LABELS.map(empty), mid: STINT_LABELS.map(empty), '3': STINT_LABELS.map(empty) }
  const byGame: Record<Dist, FatigueCell[]> = { rim: GAME_LABELS.map(empty), mid: GAME_LABELS.map(empty), '3': GAME_LABELS.map(empty) }
  // 3P の二軸（累計 × 連続）
  const grid3: FatigueCell[][] = GAME_LABELS.map(() => STINT_LABELS.map(empty))
  for (const r of rows) {
    const [bn, bm] = base.get(r.key)!
    if (bn < 30) continue // ふだんの成功率が読めない選手（試投30本未満）は除く
    const exp = (r.n * bm) / bn
    for (const c of [byStint[r.dist][r.stint], byGame[r.dist][r.game], ...(r.dist === '3' ? [grid3[r.game][r.stint]] : [])]) {
      if (!c) continue
      c.n += r.n
      c.made += r.m
      c.expected += exp
    }
  }
  const seasons = [...new Set(files.map((f) => f.season))].sort()
  const games = files.reduce((s, f) => s + f.games.length, 0)
  return { byStint, byGame, grid3, seasons, games }
}

/** 図に渡す表（fatigueTable の結果。data/viz/fatigue-summary.json に保存される） */
export type FatigueSummary = ReturnType<typeof fatigueTable>
