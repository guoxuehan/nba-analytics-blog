'use client'

import { useState } from 'react'
import { correlation, perGame, threePct, winPct, teamSeasons, type TeamSeason, type TeamThreesFile } from '@/lib/team-threes'

/**
 * 🏀 チームごとの3P: 1点＝1チームの1シーズン。左＝3P試投数（1試合平均）と勝率、右＝3P成功率と勝率。
 * 今季のチームは赤で略称つき、過去のシーズンは灰色。それぞれの相関係数を添える
 */
const W = 640
const H = 330
const PAD = { l: 46, r: 14, t: 40, b: 46 }

function Panel({
  points,
  current,
  x,
  xLabel,
  title,
  hover,
  setHover,
}: {
  points: TeamSeason[]
  current: string
  x: (t: TeamSeason) => number
  xLabel: string
  title: string
  hover: string | null
  setHover: (k: string | null) => void
}) {
  const xs = points.map(x)
  const lo = Math.floor(Math.min(...xs))
  const hi = Math.ceil(Math.max(...xs))
  const px = (v: number) => PAD.l + ((v - lo) / Math.max(1, hi - lo)) * (W - PAD.l - PAD.r)
  const py = (v: number) => PAD.t + (1 - v / 100) * (H - PAD.t - PAD.b)
  const r = correlation(xs, points.map(winPct))
  const ticks = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * i) / 4)
  const key = (t: TeamSeason) => `${t.season}:${t.abbr}`
  const sorted = [...points].sort((a, b) => (a.season === current ? 1 : 0) - (b.season === current ? 1 : 0))
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-hidden="true" style={{ marginTop: 6 }}>
      <text x={0} y={22} className="viz-value viz-strong" style={{ fontSize: 22 }}>
        {title}
      </text>
      <text x={W} y={22} textAnchor="end" className={Math.abs(r) >= 0.4 ? 'viz-value viz-strong' : 'viz-tick'} style={{ fontSize: 19 }}>
        相関 {r.toFixed(2)}
      </text>
      {[0, 25, 50, 75, 100].map((v) => (
        <g key={v}>
          <line x1={PAD.l} x2={W - PAD.r} y1={py(v)} y2={py(v)} className={v === 50 ? 'viz-axis' : 'viz-grid'} />
          <text x={PAD.l - 6} y={py(v) + 5} textAnchor="end" className="viz-tick" style={{ fontSize: 15 }}>
            {v}%
          </text>
        </g>
      ))}
      {ticks.map((v) => (
        <text key={v} x={px(v)} y={H - PAD.b + 22} textAnchor="middle" className="viz-tick" style={{ fontSize: 15 }}>
          {v.toFixed(xLabel.includes('%') ? 0 : 0)}
        </text>
      ))}
      <text x={(PAD.l + W - PAD.r) / 2} y={H - 6} textAnchor="middle" className="viz-tick" style={{ fontSize: 16 }}>
        {xLabel} →
      </text>
      {sorted.map((t) => {
        const now = t.season === current
        const k = key(t)
        return (
          <g key={k} onPointerEnter={() => setHover(k)} onPointerDown={() => setHover(k)}>
            <circle
              cx={px(x(t))}
              cy={py(winPct(t))}
              r={now ? 6 : 4}
              fill={now ? 'var(--viz-1)' : 'var(--viz-1-muted)'}
              stroke={hover === k ? 'var(--viz-ink)' : 'none'}
              strokeWidth={2}
            />
            {now && (
              <text x={px(x(t)) + 8} y={py(winPct(t)) + 4} className="viz-tick" style={{ fontSize: 12 }}>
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
  return (
    <figure className="viz viz-team-threes" aria-label={`${title}。${subtitle}`}>
      <figcaption className="viz-head" style={{ textAlign: 'center' }}>
        <span className="viz-title">{title}</span>
        <span className="viz-subtitle">{subtitle}</span>
      </figcaption>
      <div className="viz-plot" onPointerLeave={() => setHover(null)}>
        <Panel points={points} current={current} x={perGame} xLabel="3P試投数（1試合平均・本）" title="本数と勝率" hover={hover} setHover={setHover} />
        <Panel points={points} current={current} x={threePct} xLabel="3P成功率（%）" title="成功率と勝率" hover={hover} setHover={setHover} />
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
                {perGame(h).toFixed(1)}本・{threePct(h).toFixed(1)}%
              </span>
            </div>
          </div>
        )}
      </div>
      <p className="viz-source">
        1点＝1チームの1シーズン（{seasons[0]}〜{current}のレギュラーシーズン、{current}は{' '}
        {Math.max(...points.filter((p) => p.season === current).map((p) => p.g))}試合時点）・赤が今季・相関は全シーズンのチームで計算・出典: ESPN（試合経過データ）
      </p>
    </figure>
  )
}
