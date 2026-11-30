'use client'

import { useState } from 'react'

/**
 * 🔁 逆転マップ: 第4Qの残り時間（横）× 追っている点差（縦）のマスに、追っていた側が最後に勝った割合を書く。
 * 色が濃いほど逆転が多い。試合数が少ないマス（10試合未満）は割合を出さない
 */
export type ComebackData = {
  season: string
  through: string
  games: number
  left: number[]
  deficits: { lo: number; hi: number; label: string }[]
  cells: { left: number; lo: number; hi: number; n: number; won: number }[]
}

const MIN_GAMES = 10
const W = 640
const LABEL_W = 92
const TOP = 50
const CELL_H = 48
const COL_W = (W - LABEL_W - 8) / 9

export function ComebackMap({ data, title, subtitle }: { data: ComebackData; title: string; subtitle: string }) {
  const [hover, setHover] = useState<{ r: number; c: number } | null>(null)
  const cell = (left: number, lo: number) => data.cells.find((x) => x.left === left && x.lo === lo)
  const height = TOP + data.deficits.length * CELL_H + 30
  const h = hover && cell(data.left[hover.c], data.deficits[hover.r].lo)

  return (
    <figure className="viz viz-comeback" aria-label={`${title}。${subtitle}`}>
      <figcaption className="viz-head" style={{ textAlign: 'center' }}>
        <span className="viz-title">{title}</span>
        <span className="viz-subtitle">{subtitle}</span>
      </figcaption>
      <div className="viz-plot" onPointerLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${height}`} width="100%" role="img" aria-hidden="true">
          <text x={LABEL_W + (COL_W * 9) / 2} y={20} className="viz-tick" textAnchor="middle" style={{ fontSize: 15 }}>
            第4Q 残り時間 →
          </text>
          {data.left.map((left, c) => (
            <text key={left} x={LABEL_W + COL_W * (c + 0.5)} y={TOP - 8} className="viz-tick" textAnchor="middle" style={{ fontSize: 16 }}>
              {left}分
            </text>
          ))}
          {data.deficits.map((d, r) => (
            <g key={d.lo}>
              <text x={LABEL_W - 8} y={TOP + CELL_H * (r + 0.5) + 5} className="viz-tick" textAnchor="end" style={{ fontSize: 16 }}>
                {d.label}差
              </text>
              {data.left.map((left, c) => {
                const x = cell(left, d.lo)
                const enough = !!x && x.n >= MIN_GAMES
                const rate = enough ? x!.won / x!.n : 0
                const px = LABEL_W + COL_W * c
                const py = TOP + CELL_H * r
                return (
                  <g key={left} onPointerEnter={() => setHover({ r, c })} onPointerDown={() => setHover({ r, c })}>
                    <rect
                      x={px + 1}
                      y={py + 1}
                      width={COL_W - 2}
                      height={CELL_H - 2}
                      rx={3}
                      fill={enough && rate > 0 ? 'var(--viz-1)' : 'var(--viz-gridline)'}
                      fillOpacity={enough && rate > 0 ? Math.min(1, 0.12 + rate * 1.8) : 1}
                      stroke={hover && hover.r === r && hover.c === c ? 'var(--viz-ink)' : 'none'}
                    />
                    <text
                      x={px + COL_W / 2}
                      y={py + CELL_H / 2 + 5}
                      textAnchor="middle"
                      className={rate >= 0.25 ? 'viz-value viz-strong' : 'viz-tick'}
                      style={{ fontSize: 19, ...(rate >= 0.3 ? { fill: '#fff' } : {}) }}
                    >
                      {enough ? `${Math.round(rate * 100)}%` : '–'}
                    </text>
                  </g>
                )
              })}
            </g>
          ))}
          <text x={W - 8} y={height - 6} className="viz-tick" textAnchor="end" style={{ fontSize: 14 }}>
            色が濃いほど逆転が多い・「–」は10試合未満
          </text>
        </svg>
        {h && hover && (
          <div className="viz-tip" style={{ left: Math.min((LABEL_W + COL_W * hover.c) / W, 0.7) * 100 + '%', top: 0 }}>
            <div className="viz-tip-title">
              第4Q残り{h.left}分・{data.deficits[hover.r].label}差
            </div>
            <div className="viz-tip-row">
              <span className="viz-tip-name">追っていた側が勝った</span>
              <span className="viz-tip-value">
                {h.won}/{h.n}試合
              </span>
            </div>
          </div>
        )}
      </div>
      <p className="viz-source">
        {data.season} レギュラーシーズン {data.through} まで・{data.games.toLocaleString('ja-JP')}試合・点差は各分の終わり時点・延長の勝ちも含む・出典: ESPN（試合経過データ）
      </p>
    </figure>
  )
}

/** 見出しに使う数字: 第4Q残り6分に10点差以上を追った試合と、そのうち逆転した試合 */
export function lateDeficit(data: ComebackData, left = 6, from = 10): { n: number; won: number } {
  return data.cells
    .filter((x) => x.left === left && x.lo >= from)
    .reduce((a, x) => ({ n: a.n + x.n, won: a.won + x.won }), { n: 0, won: 0 })
}
