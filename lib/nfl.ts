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
  /** チーム → レギュラーシーズンの成績と効率（v2〜） */
  teamStats?: Record<string, TeamStat>
  /** QB（名前）→ ドロップバック（パス・スクランブル・サック）の効率（レギュラーシーズン。v2〜） */
  qbs?: Record<string, { team: string; db: number; epa: number; cpoeSum: number; cpoeN: number }>
  /** FG の距離の区切り → 試投と成功（v2〜） */
  fgDist?: Record<string, { att: number; made: number }>
  /** 試合ごとの結果と、勝ったチームの最も苦しい場面（v2〜） */
  results?: GameResult[]
}

export type TeamStat = {
  g: number
  w: number
  l: number
  t: number
  pf: number
  pa: number
  /** 攻撃のプレー（パス・ラン）の数と EPA の合計、成功（EPA>0）の数 */
  offN: number
  offEpa: number
  offSucc: number
  passN: number
  passEpa: number
  rushN: number
  rushEpa: number
  /** 守備で受けたプレーの数と EPA の合計 */
  defN: number
  defEpa: number
  /** 序盤のダウン（1st・2nd、勝率20〜80%、前後半の残り2分より前）のプレー数とパスの数 */
  earlyN: number
  earlyPass: number
}

export type GameResult = {
  week: number
  date: string
  post: boolean
  home: string
  away: string
  hs: number
  as: number
  /** 勝ったチームの、試合中の最も低い勝率（nflverse のモデル。0〜1） */
  winnerMinWp: number
  /** 勝ったチームが追った最大の点差 */
  winnerMaxDeficit: number
}

export const emptyTeamStat = (): TeamStat => ({
  g: 0, w: 0, l: 0, t: 0, pf: 0, pa: 0, offN: 0, offEpa: 0, offSucc: 0, passN: 0, passEpa: 0, rushN: 0, rushEpa: 0,
  defN: 0, defEpa: 0, earlyN: 0, earlyPass: 0,
})

/** FG の距離（ヤード）の区切り */
export const FG_BINS: { lo: number; hi: number; label: string }[] = [
  { lo: 0, hi: 39, label: '39ヤード以下' },
  { lo: 40, hi: 49, label: '40〜49ヤード' },
  { lo: 50, hi: 54, label: '50〜54ヤード' },
  { lo: 55, hi: 99, label: '55ヤード以上' },
]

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
  lines.push(...nflSeasonLines(files, head))
  return lines
}

const epa = (sum: number, n: number) => (n > 0 ? signed(sum / n, 3) : '—')
const record = (t: TeamStat) => `${t.w}勝${t.l}敗${t.t ? `${t.t}分` : ''}`

/** チーム・QB・プレーの選び方・FG・試合結果の行（v2 の集計があるときだけ） */
function nflSeasonLines(files: NflSeasonFile[], head: string): string[] {
  const lines: string[] = []
  const last = files[files.length - 1]
  const ts = last.teamStats
  if (ts && Object.keys(ts).length >= 20) {
    const teams = Object.entries(ts).map(([team, t]) => ({ team, ...t }))
    const fmtOff = (t: (typeof teams)[number]) => `${t.team} ${epa(t.offEpa, t.offN)}（${record(t)}）`
    const fmtDef = (t: (typeof teams)[number]) => `${t.team} ${epa(t.defEpa, t.defN)}（${record(t)}）`
    const byOff = [...teams].sort((a, b) => b.offEpa / b.offN - a.offEpa / a.offN)
    const byDef = [...teams].sort((a, b) => a.defEpa / a.defN - b.defEpa / b.defN)
    lines.push(
      `${head} ${last.season}シーズンの攻撃の効率（1プレーあたりのEPA＝そのプレーで期待得点が何点動いたか。パスとランだけ、レギュラーシーズン）: 上位 ${byOff.slice(0, 5).map(fmtOff).join(' / ')} ｜ 下位 ${byOff.slice(-5).reverse().map(fmtOff).join(' / ')}`,
      `${head} ${last.season}シーズンの守備の効率（相手の1プレーあたりのEPA。低いほど良い）: 上位 ${byDef.slice(0, 5).map(fmtDef).join(' / ')} ｜ 下位 ${byDef.slice(-5).reverse().map(fmtDef).join(' / ')}`,
    )
    // 勝敗と得失点差のずれ（運や接戦の強さ）
    const odd = teams
      .filter((t) => t.g >= 6 && Math.sign(t.w - t.l) !== 0 && Math.sign(t.pf - t.pa) !== 0 && Math.sign(t.w - t.l) !== Math.sign(t.pf - t.pa))
      .map((t) => `${t.team} ${record(t)}・得失点差 ${t.pf - t.pa >= 0 ? '+' : ''}${t.pf - t.pa}`)
    if (odd.length)
      lines.push(`${head} ${last.season}シーズン、勝ち越し・負け越しと得失点差の符号が逆のチーム（レギュラーシーズン）: ${odd.join(' / ')}`)
    // 序盤のダウンのパス率
    const early = teams.filter((t) => t.earlyN >= 100).sort((a, b) => b.earlyPass / b.earlyN - a.earlyPass / a.earlyN)
    const fmtEarly = (t: (typeof teams)[number]) => `${t.team} ${pct(t.earlyPass, t.earlyN, 0)}（${record(t)}）`
    if (early.length >= 10)
      lines.push(
        `${head} ${last.season}シーズン、序盤のダウン（1st・2nd、勝率20〜80%、前後半の残り2分より前）にパスを選んだ割合: 高い ${early.slice(0, 5).map(fmtEarly).join(' / ')} ｜ 低い ${early.slice(-5).reverse().map(fmtEarly).join(' / ')}`,
      )
  }
  // パスとランの効率、序盤のダウンのパス率（シーズン別）
  const withStats = files.filter((f) => f.teamStats && Object.keys(f.teamStats).length >= 20)
  if (withStats.length) {
    const sum = (f: NflSeasonFile, k: keyof TeamStat) => Object.values(f.teamStats!).reduce((a, t) => a + t[k], 0)
    lines.push(
      `${head} 1プレーあたりのEPA（レギュラーシーズン、リーグ全体）: ${withStats
        .map((f) => `${f.season} パス ${epa(sum(f, 'passEpa'), sum(f, 'passN'))}・ラン ${epa(sum(f, 'rushEpa'), sum(f, 'rushN'))}`)
        .join(' / ')}`,
      `${head} 序盤のダウン（1st・2nd、勝率20〜80%）にパスを選んだ割合（リーグ全体）: ${withStats
        .map((f) => `${f.season} ${pct(sum(f, 'earlyPass'), sum(f, 'earlyN'), 0)}`)
        .join(' / ')}`,
    )
  }
  // QB
  if (last.qbs) {
    const qbs = Object.entries(last.qbs)
      .filter(([, q]) => q.db >= 200)
      .map(([name, q]) => ({ name, ...q, per: q.epa / q.db }))
      .sort((a, b) => b.per - a.per)
    const fmt = (q: (typeof qbs)[number]) =>
      `${q.name}（${q.team}）${signed(q.per, 3)}（${q.db}回${q.cpoeN ? `、CPOE ${signed(q.cpoeSum / q.cpoeN)}` : ''}）`
    if (qbs.length >= 10)
      lines.push(
        `${head} ${last.season}シーズンのQB、1ドロップバック（パス・スクランブル・サック）あたりのEPA（200回以上）: 上位 ${qbs.slice(0, 8).map(fmt).join(' / ')} ｜ 下位 ${qbs.slice(-4).reverse().map(fmt).join(' / ')}。CPOE は、パスの難しさから見込まれる成功率を何ポイント上回ったか`,
      )
  }
  // FG の距離
  const fgFiles = files.filter((f) => f.fgDist)
  if (fgFiles.length) {
    const parts = FG_BINS.map((b) => {
      const per = fgFiles
        .map((f) => {
          const c = f.fgDist![b.label]
          return c && c.att ? `${f.season} ${pct(c.made, c.att, 0)}（${c.att}本）` : null
        })
        .filter(Boolean)
      return `${b.label}: ${per.join(' / ')}`
    })
    lines.push(`${head} FG の距離ごとの成功率（シーズン別）: ${parts.join(' ｜ ')}`)
  }
  // 試合: 大逆転と直近の試合
  const all = files.flatMap((f) => (f.results ?? []).map((r) => ({ ...r, season: f.season })))
  if (all.length) {
    const fmtGame = (r: (typeof all)[number]) => {
      const homeWon = r.hs > r.as
      const [w, l, ws, ls] = homeWon ? [r.home, r.away, r.hs, r.as] : [r.away, r.home, r.as, r.hs]
      return `${r.season} 第${r.week}週${r.post ? '（プレーオフ）' : ''} ${w} ${ws}-${ls} ${l}（最大${r.winnerMaxDeficit}点差、勝率が最も低いとき ${(r.winnerMinWp * 100).toFixed(1)}%）`
    }
    const decided = all.filter((r) => r.hs !== r.as)
    const lowWp = [...decided].sort((a, b) => a.winnerMinWp - b.winnerMinWp).slice(0, 6)
    lines.push(`${head} 大逆転（勝ったチームの勝率が最も低かった試合）: ${lowWp.map(fmtGame).join(' / ')}`)
    const thisSeason = decided.filter((r) => r.season === last.season)
    if (thisSeason.length) {
      lines.push(
        `${head} ${last.season}シーズンの大逆転: ${[...thisSeason].sort((a, b) => a.winnerMinWp - b.winnerMinWp).slice(0, 5).map(fmtGame).join(' / ')}`,
      )
      const lastWeek = Math.max(...thisSeason.map((r) => r.week))
      const recent = all.filter((r) => r.season === last.season && r.week === lastWeek)
      lines.push(
        `${head} ${last.season}シーズン第${lastWeek}週の結果: ${recent
          .map((r) => `${r.away} ${r.as}-${r.hs} ${r.home}（${r.date}${r.hs !== r.as ? `、勝者の最大${r.winnerMaxDeficit}点差・最低勝率 ${(r.winnerMinWp * 100).toFixed(0)}%` : '、引き分け'}）`)
          .join(' / ')}`,
      )
    }
  }
  return lines
}
