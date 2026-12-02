'use client'

import { DIST_LABELS, GAME_LABELS, STINT_LABELS, diffOf, fatigueTable, type Dist, type FatigueCell, type FatigueFile } from '@/lib/fatigue'

/**
 * 🥵 疲労とシュート: その選手のふだんの成功率と比べて、何ポイント上下したか。
 * 上＝その試合の累計出場時間 × シュートの距離（ゴール下・ミドル・3P）
 * 下＝3Pだけを、累計出場時間 × 連続出場時間（コートに入ってから何分か）の二軸で
 * 下がった（赤）・上がった（スレート）。試投が少ないマス（300本未満）は数字を出さない
 */
const MIN_N = 300
const W = 640
const LABEL_W = 110

function Grid({
  title,
  note,
  rows,
  cols,
  cell,
  colTitle,
}: {
  title: string
  note: string
  rows: string[]
  cols: string[]
  cell: (r: number, c: number) => FatigueCell
  colTitle: string
}) {
  const top = 112
  const cellH = 50
  const colW = (W - LABEL_W - 6) / cols.length
  const height = top + rows.length * cellH + 10
  return (
    <svg viewBox={`0 0 ${W} ${height}`} width="100%" role="img" aria-hidden="true" style={{ marginTop: 10 }}>
      <text x={0} y={26} className="viz-value viz-strong" style={{ fontSize: 23 }}>
        {title}
      </text>
      <text x={0} y={52} className="viz-tick" style={{ fontSize: 17 }}>
        {note}
      </text>
      <text x={LABEL_W + (colW * cols.length) / 2} y={top - 30} textAnchor="middle" className="viz-tick" style={{ fontSize: 16 }}>
        {colTitle} →
      </text>
      {cols.map((c, j) => (
        <text key={c} x={LABEL_W + colW * (j + 0.5)} y={top - 8} textAnchor="middle" className="viz-tick" style={{ fontSize: cols.length > 4 ? 14 : 16 }}>
          {c}
        </text>
      ))}
      {rows.map((r, i) => (
        <g key={r}>
          <text x={LABEL_W - 8} y={top + cellH * (i + 0.5) + 6} textAnchor="end" className="viz-tick" style={{ fontSize: 17 }}>
            {r}
          </text>
          {cols.map((c, j) => {
            const x = cell(i, j)
            const enough = x.n >= MIN_N
            const d = enough ? diffOf(x) : 0
            const strength = Math.min(1, Math.abs(d) / 6)
            const fill = !enough || Math.abs(d) < 1 ? 'var(--viz-gridline)' : d < 0 ? 'var(--viz-1)' : 'var(--viz-2)'
            return (
              <g key={c}>
                <rect x={LABEL_W + colW * j + 1} y={top + cellH * i + 1} width={colW - 2} height={cellH - 2} rx={3} fill={fill} fillOpacity={fill === 'var(--viz-gridline)' ? 1 : 0.2 + strength * 0.8} />
                <text
                  x={LABEL_W + colW * (j + 0.5)}
                  y={top + cellH * (i + 0.5) + 7}
                  textAnchor="middle"
                  className="viz-value viz-strong"
                  style={{ fontSize: 19, ...(strength > 0.55 && Math.abs(d) >= 1 ? { fill: '#fff' } : {}) }}
                >
                  {enough ? `${d > 0 ? '+' : ''}${d.toFixed(1)}` : '–'}
                </text>
              </g>
            )
          })}
        </g>
      ))}
    </svg>
  )
}

export function FatigueMap({ files, title, subtitle }: { files: FatigueFile[]; title: string; subtitle: string }) {
  const t = fatigueTable(files)
  const dists: Dist[] = ['3', 'mid', 'rim']
  const shots = dists.reduce((s, d) => s + t.byGame[d].reduce((a, c) => a + c.n, 0), 0)
  return (
    <figure className="viz viz-fatigue" aria-label={`${title}。${subtitle}`}>
      <figcaption className="viz-head" style={{ textAlign: 'center' }}>
        <span className="viz-title">{title}</span>
        <span className="viz-subtitle">{subtitle}</span>
      </figcaption>
      <div className="viz-plot">
        <Grid
          title="距離ごと: その試合の出場時間"
          note="ふだんの成功率との差（ポイント）。赤＝下がった"
          rows={dists.map((d) => DIST_LABELS[d])}
          cols={GAME_LABELS}
          colTitle="その試合での出場時間"
          cell={(i, j) => t.byGame[dists[i]][j]}
        />
        <Grid
          title="3Pだけ: 出場時間 × 連続出場時間"
          note="縦＝その試合での出場時間、横＝コートに入ってから何分か"
          rows={GAME_LABELS}
          cols={STINT_LABELS.map((s) => s.replace('分以上', '分〜'))}
          colTitle="連続出場時間"
          cell={(i, j) => t.grid3[i][j]}
        />
      </div>
      <p className="viz-source">
        {t.seasons[0]}〜{t.seasons[t.seasons.length - 1]}のレギュラーシーズン {t.games.toLocaleString('ja-JP')}試合・{shots.toLocaleString('ja-JP')}本のシュート・
        差は「その選手のそのシーズンのふだんの成功率」との差（ポイント）・出場時間は交代の記録から計算・
        ピリオド終了3秒前以降の3Pと35フィート以上のシュートは除く・「–」は試投300本未満・出典: ESPN（試合経過データ）
      </p>
    </figure>
  )
}
