'use client'

import { ATTEMPT_BINS, PCT_BINS, cellAt, threesTable, type TeamThreesFile } from '@/lib/threes'

/**
 * 🎯 3Pの勝率マップ: 横＝3P試投数の差（相手より何本多く打ったか）、縦＝3P成功率の差。マスに勝率を書く。
 * 赤が濃いほど勝ち、灰色が濃いほど負け。試合数が少ないマス（30未満）は数字を出さない
 */
const MIN_N = 30
/** 狭い画面でも重ならない短い見出し（ATTEMPT_BINS と同じ順） */
const SHORT = ['10本以上少', '4〜9本少', '±3本', '4〜9本多', '10本以上多']
const W = 640
const LABEL_W = 150
const TOP = 64
const CELL_H = 52
const COL_W = (W - LABEL_W - 6) / ATTEMPT_BINS.length

export function ThreesMap({ files, title, subtitle }: { files: TeamThreesFile[]; title: string; subtitle: string }) {
  const t = threesTable(files)
  const height = TOP + PCT_BINS.length * CELL_H + 40
  return (
    <figure className="viz viz-threes" aria-label={`${title}。${subtitle}`}>
      <figcaption className="viz-head" style={{ textAlign: 'center' }}>
        <span className="viz-title">{title}</span>
        <span className="viz-subtitle">{subtitle}</span>
      </figcaption>
      <div className="viz-plot">
        <svg viewBox={`0 0 ${W} ${height}`} width="100%" role="img" aria-hidden="true">
          <text x={LABEL_W + (COL_W * ATTEMPT_BINS.length) / 2} y={20} textAnchor="middle" className="viz-tick" style={{ fontSize: 17 }}>
            3P試投数の差（相手より）→
          </text>
          {ATTEMPT_BINS.map((b, a) => (
            <text key={b.label} x={LABEL_W + COL_W * (a + 0.5)} y={TOP - 10} textAnchor="middle" className="viz-tick" style={{ fontSize: 16 }}>
              {SHORT[a] ?? b.label}
            </text>
          ))}
          <text x={4} y={TOP - 10} className="viz-tick" style={{ fontSize: 15 }}>
            3P成功率の差 ↓
          </text>
          {PCT_BINS.map((pb, p) => (
            <g key={pb.label}>
              <text x={LABEL_W - 8} y={TOP + CELL_H * (p + 0.5) + 6} textAnchor="end" className="viz-tick" style={{ fontSize: 17 }}>
                {pb.label.replace('（±5pt）', '')}
              </text>
              {ATTEMPT_BINS.map((ab, a) => {
                const c = cellAt(t.cells, a, p)
                const enough = c.n >= MIN_N
                const rate = enough ? c.won / c.n : 0.5
                const strength = Math.abs(rate - 0.5) * 2 // 0〜1
                const fill = !enough ? 'var(--viz-gridline)' : rate >= 0.5 ? 'var(--viz-1)' : 'var(--viz-2)'
                const px = LABEL_W + COL_W * a
                const py = TOP + CELL_H * p
                return (
                  <g key={ab.label}>
                    <rect x={px + 1} y={py + 1} width={COL_W - 2} height={CELL_H - 2} rx={3} fill={fill} fillOpacity={enough ? 0.12 + strength * 0.88 : 1} />
                    <text
                      x={px + COL_W / 2}
                      y={py + CELL_H / 2 + 7}
                      textAnchor="middle"
                      className="viz-value viz-strong"
                      style={{ fontSize: 20, ...(enough && strength > 0.45 ? { fill: '#fff' } : {}) }}
                    >
                      {enough ? `${Math.round(rate * 100)}%` : '–'}
                    </text>
                  </g>
                )
              })}
            </g>
          ))}
          <text x={W - 4} y={height - 10} textAnchor="end" className="viz-tick" style={{ fontSize: 14 }}>
            赤＝勝ちが多い・グレー＝負けが多い・「–」は{MIN_N}試合未満
          </text>
        </svg>
      </div>
      <p className="viz-source">
        {t.seasons[0]}〜{t.seasons[t.seasons.length - 1]}（レギュラーシーズン・プレーオフ）{t.games.toLocaleString('ja-JP')}試合を、両チームそれぞれの立場から数えた・
        成功率の差は「自分の3P成功率 − 相手の3P成功率」（ポイント）・出典: ESPN（試合経過データ）
      </p>
    </figure>
  )
}
