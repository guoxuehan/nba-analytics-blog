'use client'

/**
 * 🏀 全ポゼッションの行方: 今季の1回1回の攻撃が、どう終わったか（2P成功・3P成功・フリースロー・シュート失敗・ターンオーバー）を
 * 割合の棒で並べる。点が入った終わり方と、0点で終わった終わり方を色で分ける
 */
export type PossessionData = {
  season: string
  through: string
  games: string[]
  n: number
  outcomes: Record<'fg2' | 'fg3' | 'ft' | 'miss' | 'tov' | 'other', { n: number; pts: number }>
  ptsHist: number[]
  withOrb: number
}

const COLS = [
  { key: 'fg2', label: '2P成功', scored: true },
  { key: 'fg3', label: '3P成功', scored: true },
  { key: 'ft', label: 'フリー\nスロー', scored: true },
  { key: 'miss', label: 'シュート\n失敗', scored: false },
  { key: 'tov', label: 'ターン\nオーバー', scored: false },
] as const

const W = 640
const TOP = 76
const PLOT_H = 230
const LEFT = 10
const GAP = 14
const COL_W = (W - LEFT * 2 - GAP * (COLS.length - 1)) / COLS.length

/** 0点で終わった攻撃の割合（フリースローが全部外れた攻撃なども含む） */
export function scorelessShare(d: PossessionData): number {
  return d.n ? Math.round((d.ptsHist[0] / d.n) * 1000) / 10 : 0
}

export function PossessionOutcomes({ data, title, subtitle }: { data: PossessionData; title: string; subtitle: string }) {
  const share = (k: keyof PossessionData['outcomes']) => (data.n ? (data.outcomes[k].n / data.n) * 100 : 0)
  const max = Math.max(...COLS.map((c) => share(c.key)))
  const base = TOP + PLOT_H
  const x = (i: number) => LEFT + i * (COL_W + GAP)
  const h = (k: keyof PossessionData['outcomes']) => (share(k) / max) * PLOT_H
  const groupShare = (scored: boolean) => COLS.filter((c) => c.scored === scored).reduce((s, c) => s + share(c.key), 0)
  const height = base + 150
  const pts = Object.values(data.outcomes).reduce((s, o) => s + o.pts, 0)

  // 「点が入った」「0点」の括弧の高さ: それぞれの組の一番高い棒の上
  const bracket = (scored: boolean) => {
    const idx = COLS.map((c, i) => ({ c, i })).filter(({ c }) => c.scored === scored)
    const top = base - Math.max(...idx.map(({ c }) => h(c.key))) - 30
    const x0 = x(idx[0].i)
    const x1 = x(idx[idx.length - 1].i) + COL_W
    return { top: Math.max(26, top), x0, x1 }
  }

  return (
    <figure className="viz viz-possessions" aria-label={`${title}。${subtitle}`}>
      <figcaption className="viz-head" style={{ textAlign: 'center' }}>
        <span className="viz-title">{title}</span>
        <span className="viz-subtitle">{subtitle}</span>
      </figcaption>
      <div className="viz-plot">
        <svg viewBox={`0 0 ${W} ${height}`} width="100%" role="img" aria-hidden="true">
          {[true, false].map((scored) => {
            const b = bracket(scored)
            return (
              <g key={String(scored)}>
                <path d={`M${b.x0},${b.top + 8}V${b.top}H${b.x1}V${b.top + 8}`} className={scored ? 'viz-annot-line' : 'viz-annot-line viz-annot-accent'} />
                <text x={(b.x0 + b.x1) / 2} y={b.top - 9} textAnchor="middle" className={scored ? 'viz-tick' : 'viz-value viz-strong'} style={{ fontSize: 20 }}>
                  {scored ? `シュートが入った・FTを得た ${groupShare(true).toFixed(1)}%` : `外した・失った ${groupShare(false).toFixed(1)}%`}
                </text>
              </g>
            )
          })}
          <line x1={LEFT} x2={W - LEFT} y1={base} y2={base} className="viz-axis" />
          {COLS.map((c, i) => {
            const bh = h(c.key)
            const o = data.outcomes[c.key]
            return (
              <g key={c.key}>
                <rect
                  x={x(i)}
                  y={base - bh}
                  width={COL_W}
                  height={bh}
                  rx={3}
                  fill={c.scored ? 'var(--viz-2)' : 'var(--viz-1)'}
                />
                <text x={x(i) + COL_W / 2} y={base + 30} textAnchor="middle" className="viz-value viz-strong" style={{ fontSize: 30 }}>
                  {share(c.key).toFixed(1)}%
                </text>
                {c.label.split('\n').map((line, k) => (
                  <text key={k} x={x(i) + COL_W / 2} y={base + 60 + k * 23} textAnchor="middle" className="viz-tick" style={{ fontSize: 20 }}>
                    {line}
                  </text>
                ))}
                {c.scored && (
                  <text x={x(i) + COL_W / 2} y={base + 132} textAnchor="middle" className="viz-tick" style={{ fontSize: 17 }}>
                    平均{(o.pts / Math.max(1, o.n)).toFixed(2)}点
                  </text>
                )}
              </g>
            )
          })}
        </svg>
      </div>
      <p className="viz-source">
        {data.season} レギュラーシーズン {data.through} まで・{data.games.length.toLocaleString('ja-JP')}試合・{data.n.toLocaleString('ja-JP')}ポゼッション（1回あたり平均{(pts / Math.max(1, data.n)).toFixed(2)}点）・
        2P・3P成功はアンドワンを含む・フリースロー＝FGが入らずフリースローを打った攻撃・その他（ピリオド終了など）{share('other').toFixed(1)}%は除く・出典: ESPN（試合経過データ）
      </p>
    </figure>
  )
}
