'use client'

import decidedAt from '@/data/viz/decided-at.json'
import scoringClock from '@/data/viz/scoring-clock.json'
import comeback from '@/data/viz/comeback.json'
import possessions from '@/data/viz/possessions.json'
import { PossessionData, PossessionOutcomes } from './PossessionOutcomes'
import { ComebackData, ComebackMap, lateDeficit } from './ComebackMap'
import { DecidedAt, DecidedAtData, earlyShare } from './DecidedAt'
import { ScoringClock, ScoringClockData } from './ScoringClock'

/** :::viz 名前 の1行を、対応する作品型の図にする。知らない名前は何も表示しない */
export function VizBlock({ name }: { name: string }) {
  if (name === 'scoring-clock') {
    return (
      <ScoringClock
        data={scoringClock as ScoringClockData}
        title="ブザー前の15秒に、点が集まる"
        subtitle="今季の全得点を、入った時刻（15秒ごと）に積み上げた。時計の1周＝試合の48分"
      />
    )
  }
  if (name === 'decided-at') {
    const data = decidedAt as DecidedAtData
    if (data.decided.length === 0) return null // 集計前は出さない
    return (
      <DecidedAt
        data={data}
        title={`${earlyShare(data).pct}%の試合は、前半のうちに決まっていた`}
        subtitle="1点＝1試合。勝ったチームが、その後一度もリードを譲らなかった時刻に置いた"
      />
    )
  }
  if (name === 'comeback-map') {
    const data = comeback as ComebackData
    if (data.games === 0) return null
    const { n, won } = lateDeficit(data)
    return (
      <ComebackMap
        data={data}
        title={`第4Q残り6分で10点差以上、逆転は${n}試合中${won}試合`}
        subtitle="追っていた側が最後に勝った割合。横＝第4Qの残り時間、縦＝その時点の点差"
      />
    )
  }
  if (name === 'possession-outcomes') {
    const data = possessions as PossessionData
    if (data.n === 0) return null
    return (
      <PossessionOutcomes
        data={data}
        title="攻撃の約半分は、0点で終わる"
        subtitle="今季の全ポゼッション（1回の攻撃）が、どう終わったか。得点した終わり方は、1回あたりの平均得点も示した"
      />
    )
  }
  return null
}
