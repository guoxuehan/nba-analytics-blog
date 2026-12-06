/**
 * NFL の全プレーの集計（scripts/nfl/fetch-nfl.ts が data/nfl/ に保存）を読み、発見シートの行を作る
 */

// ─── 区切り ─────────────────────────────────────────────────────

/** 4thダウンの残りヤード */
export const YARD_BINS: { lo: number; hi: number; label: string }[] = [
  { lo: 1, hi: 1, label: '残り1ヤード' },
  { lo: 2, hi: 2, label: '残り2ヤード' },
  { lo: 3, hi: 3, label: '残り3ヤード' },
  { lo: 4, hi: 5, label: '残り4〜5ヤード' },
  { lo: 6, hi: 10, label: '残り6〜10ヤード' },
  { lo: 11, hi: 99, label: '残り11ヤード以上' },
]

/** フィールドの位置（相手のエンドゾーンまでのヤード） */
export const FIELD_BINS: { lo: number; hi: number; label: string }[] = [
  { lo: 1, hi: 9, label: '敵陣1〜9ヤード（ゴール前）' },
  { lo: 10, hi: 19, label: '敵陣10〜19ヤード' },
  { lo: 20, hi: 29, label: '敵陣20〜29ヤード' },
  { lo: 30, hi: 39, label: '敵陣30〜39ヤード' },
  { lo: 40, hi: 50, label: '敵陣40ヤード〜中央' },
  { lo: 51, hi: 65, label: '自陣35〜49ヤード' },
  { lo: 66, hi: 99, label: '自陣1〜34ヤード' },
]

/** 逆転を見る時点（試合の残り秒数。第4Qは900秒から） */
export const COMEBACK_TIMES = [900, 600, 300, 120] as const
export const COMEBACK_TIME_LABEL: Record<number, string> = {
  900: '第4Q開始',
  600: '残り10分',
  300: '残り5分',
  120: '残り2分',
}

/** 点差（NFLは3点＝FG、7〜8点＝TD1本、9点以上＝2回の得点が要る） */
export const MARGIN_BINS: { lo: number; hi: number; label: string }[] = [
  { lo: 1, hi: 3, label: '1〜3点差' },
  { lo: 4, hi: 6, label: '4〜6点差' },
  { lo: 7, hi: 8, label: '7〜8点差' },
  { lo: 9, hi: 11, label: '9〜11点差' },
  { lo: 12, hi: 16, label: '12〜16点差' },
  { lo: 17, hi: 21, label: '17〜21点差' },
  { lo: 22, hi: 999, label: '22点差以上' },
]

export function binOf(bins: { lo: number; hi: number }[], v: number): number {
  if (Number.isNaN(v)) return -1
  return bins.findIndex((b) => v >= b.lo && v <= b.hi)
}

export function comebackBin(T: number, margin: number): string | null {
  const b = binOf(MARGIN_BINS, margin)
  return b < 0 ? null : `${T}|${b}`
}

/** NFL のシーズン（9月開幕〜翌2月）。1〜7月は前年のシーズン */
export function currentNflSeason(now = new Date()): number {
  return now.getUTCMonth() < 7 ? now.getUTCFullYear() - 1 : now.getUTCFullYear()
}

// ─── 集計ファイルの形 ───────────────────────────────────────────

export type FourthCell = {
  n: number
  go: number
  goConv: number
  goEpa: number
  goWpa: number
  punt: number
  puntEpa: number
  puntWpa: number
  fg: number
  fgMade: number
  fgEpa: number
  fgWpa: number
}

export const emptyFourthCell = (): FourthCell => ({
  n: 0, go: 0, goConv: 0, goEpa: 0, goWpa: 0, punt: 0, puntEpa: 0, puntWpa: 0, fg: 0, fgMade: 0, fgEpa: 0, fgWpa: 0,
})

export type NflSeasonFile = {
  v: number
  season: number
  /** 集計に入った最後の試合日 */
  through: string
  games: number
  /** `${残りヤードの区切り}|${位置の区切り}` → 4thダウンの集計 */
  fourth: Record<string, FourthCell>
  /** `${残り秒数}|${点差の区切り}` → リードされていたチームの勝ち数 */
  comeback: Record<string, { n: number; win: number; tie: number }>
  twoPt: { att: number; made: number }
  xp: { att: number; made: number }
  /** チーム → 敵陣・残り1〜2ヤードの4thダウン（レギュラーシーズン） */
  teams: Record<string, { n: number; go: number; conv: number; coach: string }>
}

// ─── 発見シートの行 ─────────────────────────────────────────────

const pct = (a: number, b: number, d = 1) => (b > 0 ? `${((a / b) * 100).toFixed(d)}%` : '—')
const signed = (v: number, d = 1) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}`

function mergeFourth(files: NflSeasonFile[]): Record<string, FourthCell> {
  const out: Record<string, FourthCell> = {}
  for (const f of files)
    for (const [k, c] of Object.entries(f.fourth)) {
      const o = (out[k] ??= emptyFourthCell())
      for (const key of Object.keys(c) as (keyof FourthCell)[]) o[key] += c[key]
    }
  return out
}

/**
 * NFL の発見シート。files はシーズン順（古い→新しい）。
 * 勝率の増減（WPA）は、そのプレーの前後で攻撃側の勝つ確率が何ポイント動いたか（nflverse のモデル）。
 */
export function nflDiscoveryLines(files: NflSeasonFile[]): string[] {
  if (files.length === 0) return []
  const first = files[0].season
  const last = files[files.length - 1]
  const games = files.reduce((s, f) => s + f.games, 0)
  const head = `[発見 NFL ${first}〜${last.season}シーズン ${games}試合]`
  const lines: string[] = [
    `${head} データは nflverse の全プレー記録（${last.season}シーズンは ${last.through} の試合まで）。4thダウンは、勝率10〜90%で前後半の残り2分より前の場面だけ。勝率の増減は nflverse のモデルで、そのプレーの前後に攻撃側の勝つ確率が何ポイント動いたか`,
  ]

  // 4thダウン: 残りヤード × 位置
  const fourth = mergeFourth(files)
  let goBetterKick = 0
  let goBetterAll = 0
  for (let fb = 0; fb < FIELD_BINS.length; fb++) {
    const parts: string[] = []
    for (let yb = 0; yb < YARD_BINS.length; yb++) {
      const c = fourth[`${yb}|${fb}`]
      if (!c || c.n < 30) continue
      const kick = c.punt + c.fg
      const goW = c.go ? (c.goWpa / c.go) * 100 : NaN
      const kickW = kick ? ((c.puntWpa + c.fgWpa) / kick) * 100 : NaN
      if (c.go >= 20 && kick >= 20 && goW > kickW) {
        goBetterKick += kick
        goBetterAll += c.n
      }
      parts.push(
        `${YARD_BINS[yb].label} ${c.n}回: ギャンブル ${pct(c.go, c.n, 0)}` +
          (c.go >= 20 ? `（成功 ${pct(c.goConv, c.go, 0)}、勝率 ${signed(goW)}ポイント）` : '') +
          (c.punt >= 20 ? ` / パント ${pct(c.punt, c.n, 0)}（勝率 ${signed((c.puntWpa / c.punt) * 100)}ポイント）` : '') +
          (c.fg >= 20 ? ` / FG ${pct(c.fg, c.n, 0)}（成功 ${pct(c.fgMade, c.fg, 0)}、勝率 ${signed((c.fgWpa / c.fg) * 100)}ポイント）` : ''),
      )
    }
    if (parts.length) lines.push(`${head} 4thダウン・${FIELD_BINS[fb].label}: ${parts.join(' / ')}`)
  }
  if (goBetterAll > 0)
    lines.push(
      `${head} 4thダウン: ギャンブルのほうが平均で勝率を上げていた場面（残りヤード×位置の区切りで、ギャンブルとキックがそれぞれ20回以上）${goBetterAll}回のうち、パントかFGを選んだのは ${goBetterKick}回（${pct(goBetterKick, goBetterAll)}）。ギャンブルを選ぶのは成功しやすい場面に偏るので、差の一部は選び方による`,
    )

  // シーズンごとの積極性（敵陣・残り1〜2ヤード）
  const trend = files
    .map((f) => {
      const t = Object.values(f.teams).reduce((a, x) => ({ n: a.n + x.n, go: a.go + x.go }), { n: 0, go: 0 })
      return t.n ? `${f.season} ${pct(t.go, t.n, 0)}（${t.n}回）` : null
    })
    .filter(Boolean)
  lines.push(`${head} 敵陣で残り1〜2ヤードの4thダウンにギャンブルした割合（レギュラーシーズン）: ${trend.join(' / ')}`)

  // 今季のチーム別
  const teams = Object.entries(last.teams)
    .filter(([, t]) => t.n >= 6)
    .map(([team, t]) => ({ team, ...t, rate: t.go / t.n }))
    .sort((a, b) => b.rate - a.rate)
  const fmt = (t: (typeof teams)[number]) =>
    `${t.team}（${t.coach}）${pct(t.go, t.n, 0)}（${t.go}/${t.n}回、成功 ${t.conv}回）`
  if (teams.length >= 10) {
    lines.push(`${head} ${last.season}シーズン、敵陣で残り1〜2ヤードの4thダウンにギャンブルした割合が高いチーム: ${teams.slice(0, 5).map(fmt).join(' / ')}`)
    lines.push(`${head} ${last.season}シーズン、同じ場面でギャンブルした割合が低いチーム: ${teams.slice(-5).reverse().map(fmt).join(' / ')}`)
  }

  // 逆転: 残り時間 × 点差
  for (const T of COMEBACK_TIMES) {
    const parts: string[] = []
    for (let mb = 0; mb < MARGIN_BINS.length; mb++) {
      const c = files.reduce(
        (a, f) => {
          const x = f.comeback[`${T}|${mb}`]
          return x ? { n: a.n + x.n, win: a.win + x.win, tie: a.tie + x.tie } : a
        },
        { n: 0, win: 0, tie: 0 },
      )
      if (c.n < 20) continue
      parts.push(`${MARGIN_BINS[mb].label} ${pct(c.win, c.n)}（${c.win}/${c.n}試合）`)
    }
    if (parts.length) lines.push(`${head} 逆転: ${COMEBACK_TIME_LABEL[T]}にリードされていたチームが勝った割合（引き分けは負けに数える）: ${parts.join(' / ')}`)
  }

  // 2点コンバージョンとキック
  const two = files.reduce((a, f) => ({ att: a.att + f.twoPt.att, made: a.made + f.twoPt.made }), { att: 0, made: 0 })
  const xp = files.reduce((a, f) => ({ att: a.att + f.xp.att, made: a.made + f.xp.made }), { att: 0, made: 0 })
  if (two.att && xp.att)
    lines.push(
      `${head} TD後の追加点: 2点コンバージョン 成功 ${pct(two.made, two.att)}（${two.att}回、1回あたり ${((2 * two.made) / two.att).toFixed(2)}点） / キック（PAT） 成功 ${pct(xp.made, xp.att)}（${xp.att}回、1回あたり ${(xp.made / xp.att).toFixed(2)}点）`,
    )
  lines.push(
    `${head} 2点コンバージョンの成功率（シーズン別）: ${files
      .filter((f) => f.twoPt.att)
      .map((f) => `${f.season} ${pct(f.twoPt.made, f.twoPt.att, 0)}（${f.twoPt.att}回）`)
      .join(' / ')}`,
  )
  return lines
}
