'use client'

import { late3Summary, pct, type Late3File, type Rate } from '@/lib/late3'

/**
 * 🎯 3点差を追う、残り35秒: 残り秒数の帯ごとに、選んだ手（攻める側: 早く2点か3点か / 守る側: ファウルするか）で
 * 追う側がそのピリオドで負けなかった割合を、横並びの棒で比べる。件数も添える
 */
const W = 640
const LEFT = 150
const BAR_H = 30
const GAP = 6
const GROUP_GAP = 30
/** 良い手として色を付けるのは、両方20回以上・差が5ポイント以上のときだけ（件数が少ない差は偶然でも出るため） */
const MIN_N = 20
const MIN_DIFF = 5
const MAXPCT = 55

function Panel({
  title,
  note,
  rows,
  names,
  better,
}: {
  title: string
  note: string
  rows: { label: string; a: Rate; b: Rate }[]
  names: [string, string]
  better: 'high' | 'low'
}) {
  const top = 74
  const height = top + rows.length * (BAR_H * 2 + GAP + GROUP_GAP) + 10
  const x = (p: number) => LEFT + (Math.min(p, MAXPCT) / MAXPCT) * (W - LEFT - 70)
  return (
    <svg viewBox={`0 0 ${W} ${height}`} width="100%" role="img" aria-hidden="true" style={{ marginTop: 8 }}>
      <text x={0} y={26} className="viz-value viz-strong" style={{ fontSize: 26 }}>
        {title}
      </text>
      <text x={0} y={56} className="viz-tick" style={{ fontSize: 19 }}>
        {note}
      </text>
      {rows.map((r, i) => {
        const y0 = top + i * (BAR_H * 2 + GAP + GROUP_GAP)
        const pa = pct(r.a)
        const pb = pct(r.b)
        const clear = r.a.n >= MIN_N && r.b.n >= MIN_N && Math.abs(pa - pb) >= MIN_DIFF
        const winA = clear && (better === 'high' ? pa > pb : pa < pb)
        const winB = clear && !winA
        return (
          <g key={r.label}>
            <text x={0} y={y0 + BAR_H + 6} className="viz-tick" style={{ fontSize: 20 }}>
              {r.label}
            </text>
            {[
              { name: names[0], v: pa, n: r.a.n, win: winA, y: y0 },
              { name: names[1], v: pb, n: r.b.n, win: winB, y: y0 + BAR_H + GAP },
            ].map((bar) => (
              <g key={bar.name}>
                <rect x={LEFT} y={bar.y} width={Math.max(2, x(bar.v) - LEFT)} height={BAR_H} rx={2} fill={bar.win ? 'var(--viz-1)' : 'var(--viz-1-muted)'} />
                <text x={x(bar.v) + 6} y={bar.y + BAR_H - 7} className={bar.win ? 'viz-value viz-strong' : 'viz-tick'} style={{ fontSize: 20 }}>
                  {bar.name} {bar.v.toFixed(0)}%
                  <tspan className="viz-tick" style={{ fontSize: 16 }}>
                    {' '}
                    （{bar.n}回）
                  </tspan>
                </text>
              </g>
            ))}
          </g>
        )
      })}
    </svg>
  )
}

export function LateDown3({ files, title, subtitle }: { files: Late3File[]; title: string; subtitle: string }) {
  const s = late3Summary(files)
  return (
    <figure className="viz viz-late3" aria-label={`${title}。${subtitle}`}>
      <figcaption className="viz-head" style={{ textAlign: 'center' }}>
        <span className="viz-title">{title}</span>
        <span className="viz-subtitle">{subtitle}</span>
      </figcaption>
      <div className="viz-plot">
        <Panel
          title="追う側: 3点を狙うか、早く2点か"
          note="追う側が負けなかった割合（高いほうが良い手）"
          names={['3P', '早い2P']}
          better="high"
          rows={s.attack.map((b) => ({ label: b.label, a: b.three, b: b.two }))}
        />
        <Panel
          title="守る側: わざとファウルするか"
          note="追う側が負けなかった割合（低いほうが守る側に良い手）"
          names={['ファウル', '守る']}
          better="low"
          rows={s.defense.map((b) => ({ label: b.label, a: b.foul, b: b.noFoul }))}
        />
      </div>
      <p className="viz-source">
        {s.seasons[0]}〜{s.seasons[s.seasons.length - 1]}（レギュラーシーズン・プレーオフ）{s.games.toLocaleString('ja-JP')}試合・
        第4Q・延長の残り35秒以内に3点差を追うチームがボールを得た{s.n}回・「負けなかった」＝同点で延長か逆転勝ち・
        手はその攻撃で最初に起きたこと（シュート中のファウルはFTの本数で2P・3Pに数える）・色付きは両方20回以上で5ポイント以上の差があるもの・出典: ESPN（試合経過データ）
      </p>
    </figure>
  )
}
