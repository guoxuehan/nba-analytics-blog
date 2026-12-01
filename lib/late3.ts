/**
 * 終盤の3点差（第4Q・延長の残り35秒以内に、3点差を追うチームがボールを得た場面）の集計。
 * data/viz/late-down3*.json（今季と過去のシーズン）をまとめて、残り秒数の帯ごとに
 * 「追う側がそのピリオドで負けなかった（同点で延長か、逆転勝ち）割合」を、選んだ手ごとに数える。
 * 図（LateDown3）と記者の発見シートの両方で使う
 */
export type Late3Situation = { id: string; p: number; sec: number; first: '3' | '2' | 'foul' | 'tov' | 'none'; ok: boolean; win: boolean }
export type Late3File = { season: string; through: string; games: string[]; situations: Late3Situation[] }

/** 攻める側: 早く2点か、3点か */
export const ATTACK_BANDS = [
  { lo: 25, hi: 35, label: '残り25〜35秒' },
  { lo: 13, hi: 24, label: '残り13〜24秒' },
  { lo: 3, hi: 12, label: '残り3〜12秒' },
] as const
/** 守る側: わざとファウルするか、守るか（残り0〜2秒はファウルする時間がないので除く） */
export const DEFENSE_BANDS = [
  { lo: 13, hi: 24, label: '残り13〜24秒' },
  { lo: 9, hi: 12, label: '残り9〜12秒' },
  { lo: 3, hi: 8, label: '残り3〜8秒' },
] as const

export type Rate = { n: number; ok: number }
const rate = (xs: Late3Situation[]): Rate => ({ n: xs.length, ok: xs.filter((x) => x.ok).length })

export function late3Summary(files: Late3File[]) {
  const all = files.flatMap((f) => f.situations)
  const games = files.reduce((s, f) => s + f.games.length, 0)
  const seasons = [...new Set(files.map((f) => f.season))].sort()
  const inBand = (b: { lo: number; hi: number }) => all.filter((x) => x.sec >= b.lo && x.sec <= b.hi)
  return {
    games,
    seasons,
    n: all.length,
    attack: ATTACK_BANDS.map((b) => ({ ...b, three: rate(inBand(b).filter((x) => x.first === '3')), two: rate(inBand(b).filter((x) => x.first === '2')) })),
    defense: DEFENSE_BANDS.map((b) => ({ ...b, foul: rate(inBand(b).filter((x) => x.first === 'foul')), noFoul: rate(inBand(b).filter((x) => x.first !== 'foul')) })),
  }
}

export const pct = (r: Rate) => (r.n ? Math.round((r.ok / r.n) * 1000) / 10 : 0)
