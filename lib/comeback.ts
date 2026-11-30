/**
 * 逆転の確率: data/viz/margins.json（各試合の1分ごとの点差と勝者）から、
 * 「第4Q残り◯分に◯点差を追っていたチームが、最後に勝った割合」を数える。
 * 図（ComebackMap）と、記者の発見シートの両方で使う
 */
export type MarginsData = {
  season: string
  through: string
  games: string[]
  margins: { id: string; m: number[]; w: 1 | -1; ot: boolean }[]
}

/** 第4Qの残り時間（分）。m[] の添字は 48 − 残り分 */
export const LEFT_MINUTES = [12, 10, 8, 6, 5, 4, 3, 2, 1] as const
/** 点差の区切り（追う側から見た点差） */
export const DEFICITS = [
  { lo: 1, hi: 3, label: '1〜3点' },
  { lo: 4, hi: 6, label: '4〜6点' },
  { lo: 7, hi: 9, label: '7〜9点' },
  { lo: 10, hi: 12, label: '10〜12点' },
  { lo: 13, hi: 15, label: '13〜15点' },
  { lo: 16, hi: 999, label: '16点以上' },
] as const

export type ComebackCell = { left: number; lo: number; hi: number; n: number; won: number }

export function comebackTable(data: MarginsData): ComebackCell[] {
  const cells: ComebackCell[] = []
  for (const left of LEFT_MINUTES) {
    for (const { lo, hi } of DEFICITS) {
      let n = 0
      let won = 0
      for (const g of data.margins) {
        const v = g.m[48 - left]
        const d = Math.abs(v)
        if (v === 0 || d < lo || d > hi) continue
        n++
        // v > 0 ならホームがリード → 追う側はアウェイ（-1）
        if (g.w === (v > 0 ? -1 : 1)) won++
      }
      cells.push({ left, lo, hi, n, won })
    }
  }
  return cells
}

/** ある残り時間で、◯点差以上を追った試合と、そのうち逆転した試合 */
export function comebackAtLeast(data: MarginsData, left: number, deficit: number): { n: number; won: number } {
  let n = 0
  let won = 0
  for (const g of data.margins) {
    const v = g.m[48 - left]
    if (Math.abs(v) < deficit) continue
    n++
    if (g.w === (v > 0 ? -1 : 1)) won++
  }
  return { n, won }
}
