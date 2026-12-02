'use client'

import { useState } from 'react'
import { correlation, perGame, threePct, winPct, teamSeasons, type TeamSeason, type TeamThreesFile } from '@/lib/team-threes'

/**
 * 🏀 チームごとの3P: 1点＝1チームの1シーズン。
 * 上＝3P試投数（1試合平均）× 3P成功率（点の色＝勝率）: 本数型か確率型か、どちらが勝っているか
 * 下＝3P成功数（1試合平均＝試投数 × 成功率）× 勝率
 * 今季のチームは大きい点と略称。相関係数を添える
 */
const W = 640
const H = 340
const PAD = { l: 50, r: 16, t: 42, b: 48 }

const made = (t: TeamSeason) => t.pm / t.g

type Axis = { get: (t: TeamSeason) => number; label: string; unit: string; digits: number }

function range(vs: number[], pad: number): [number, number] {
  return [Math.floor(Math.min(...vs) - pad), Math.ceil(Math.max(...vs) + pad)]
}

function Panel({
  points,
  current,
  x,
  y,
  title,
  colorByWin,
  hover,
  setHover,
}: {
  points: TeamSeason[]
  current: string
  x: Axis
  y: Axis
  title: string
  colorByWin: boolean
  hover: string | null
  setHover: (k: string | null) => void
}) {
  const xs = points.map(x.get)
  const ys = points.map(y.get)
  const [x0, x1] = range(xs, 0.5)
  const [y0, y1] = y.unit === '%' && y.label === '勝率' ? [0, 100] : range(ys, 0.5)
  const px = (v: number) => PAD.l + ((v - x0) / Math.max(1e-9, x1 - x0)) * (W - PAD.l - PAD.r)
  const py = (v: number) => PAD.t + (1 - (v - y0) / Math.max(1e-9, y1 - y0)) * (H - PAD.t - PAD.b)
  const r = correlation(xs, ys)
  const ticks = (a: number, b: number) => Array.from({ length: 5 }, (_, i) => a + ((b - a) * i) / 4)
  const key = (t: TeamSeason) => `${t.season}:${t.abbr}`
  const sorted = [...points].sort((a, b) => (a.season === current ? 1 : 0) - (b.season === current ? 1 : 0))
  // 勝率で色を付ける: 50%より上は赤、下はスレート。離れるほど濃い
  const fill = (t: TeamSeason) => (winPct(t) >= 50 ? 'var(--viz-1)' : 'var(--viz-2)')
  const opacity = (t: TeamSeason) => 0.25 + (Math.min(30, Math.abs(winPct(t) - 50)) / 30) * 0.75
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-hidden="true" style={{ marginTop: 8 }}>
      <text x={0} y={24} className="viz-value viz-strong" style={{ fontSize: 22 }}>
        {title}
      </text>
      <text x={W} y={24} textAnchor="end" className={Math.abs(r) >= 0.4 ? 'viz-value viz-strong' : 'viz-tick'} style={{ fontSize: 19 }}>
        相関 {r.toFixed(2)}
      </text>
      {ticks(y0, y1).map((v) => (
        <g key={`y${v}`}>
          <line x1={PAD.l} x2={W - PAD.r} y1={py(v)} y2={py(v)} className="viz-grid" />
          <text x={PAD.l - 6} y={py(v) + 5} textAnchor="end" className="viz-tick" style={{ fontSize: 15 }}>
            {v.toFixed(y.digits)}
            {y.unit === '%' ? '%' : ''}
          </text>
        </g>
      ))}
      {ticks(x0, x1).map((v) => (
        <text key={`x${v}`} x={px(v)} y={H - PAD.b + 22} textAnchor="middle" className="viz-tick" style={{ fontSize: 15 }}>
          {v.toFixed(x.digits)}
        </text>
      ))}
      <text x={(PAD.l + W - PAD.r) / 2} y={H - 6} textAnchor="middle" className="viz-tick" style={{ fontSize: 16 }}>
        {x.label}（{x.unit}）→
      </text>
      <text x={4} y={PAD.t - 8} className="viz-tick" style={{ fontSize: 15 }}>
        ↑ {y.label}
      </text>
      {sorted.map((t) => {
        const now = t.season === current
        const k = key(t)
        return (
          <g key={k} onPointerEnter={() => setHover(k)} onPointerDown={() => setHover(k)}>
            <circle
              cx={px(x.get(t))}
              cy={py(y.get(t))}
              r={now ? 6.5 : 4}
              fill={colorByWin ? fill(t) : now ? 'var(--viz-1)' : 'var(--viz-1-muted)'}
              fillOpacity={colorByWin ? opacity(t) : 1}
              stroke={hover === k ? 'var(--viz-ink)' : now ? 'var(--viz-paper)' : 'none'}
              strokeWidth={hover === k ? 2.5 : 1}
            />
            {now && (
              <text x={px(x.get(t)) + 8} y={py(y.get(t)) + 4} className="viz-tick" style={{ fontSize: 12 }}>
                {t.abbr}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}

export function TeamThreesScatter({ files, title, subtitle }: { files: TeamThreesFile[]; title: string; subtitle: string }) {
  const [hover, setHover] = useState<string | null>(null)
  const points = teamSeasons(files)
  if (points.length === 0) return null
  const seasons = [...new Set(points.map((p) => p.season))].sort()
  const current = seasons[seasons.length - 1]
  const h = points.find((p) => `${p.season}:${p.abbr}` === hover)
  const attempts: Axis = { get: perGame, label: '3P試投数（1試合平均）', unit: '本', digits: 0 }
  const accuracy: Axis = { get: threePct, label: '3P成功率', unit: '%', digits: 0 }
  const makes: Axis = { get: made, label: '3P成功数（1試合平均）= 試投数 × 成功率', unit: '本', digits: 0 }
  const wins: Axis = { get: winPct, label: '勝率', unit: '%', digits: 0 }
  return (
    <figure className="viz viz-team-threes" aria-label={`${title}。${subtitle}`}>
      <figcaption className="viz-head" style={{ textAlign: 'center' }}>
        <span className="viz-title">{title}</span>
        <span className="viz-subtitle">{subtitle}</span>
      </figcaption>
      <div className="viz-plot" onPointerLeave={() => setHover(null)}>
        <Panel points={points} current={current} x={attempts} y={accuracy} title="本数と成功率（点の色＝勝率）" colorByWin hover={hover} setHover={setHover} />
        <Panel points={points} current={current} x={makes} y={wins} title="3P成功数と勝率" colorByWin={false} hover={hover} setHover={setHover} />
        {h && (
          <div className="viz-tip" style={{ left: '30%', top: 0 }}>
            <div className="viz-tip-title">
              {h.abbr}（{h.season}）
            </div>
            <div className="viz-tip-row">
              <span className="viz-tip-name">勝敗</span>
              <span className="viz-tip-value">
                {h.w}勝{h.g - h.w}敗
              </span>
            </div>
            <div className="viz-tip-row">
              <span className="viz-tip-name">3P</span>
              <span className="viz-tip-value">
                {perGame(h).toFixed(1)}本中{made(h).toFixed(1)}本（{threePct(h).toFixed(1)}%）
              </span>
            </div>
          </div>
        )}
      </div>
      <p className="viz-source">
        1点＝1チームの1シーズン（{seasons[0]}〜{current}のレギュラーシーズン。{current}は途中）・大きい点と略称が今季・
        上の図の色は勝率（赤＝5割以上、スレート＝5割未満、5割から離れるほど濃い）・相関は全シーズンのチームで計算・出典: ESPN（試合経過データ）
      </p>
    </figure>
  )
}
