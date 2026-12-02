'use client'

import decidedAt from '@/data/viz/decided-at.json'
import scoringClock from '@/data/viz/scoring-clock.json'
import comeback from '@/data/viz/comeback.json'
import possessions from '@/data/viz/possessions.json'
import late3Now from '@/data/viz/late-down3.json'
import late3_2526 from '@/data/viz/late-down3-2025-26-regular.json'
import late3_2526po from '@/data/viz/late-down3-2025-26-playoffs.json'
import late3_2425 from '@/data/viz/late-down3-2024-25-regular.json'
import late3_2324 from '@/data/viz/late-down3-2023-24-regular.json'
import { LateDown3 } from './LateDown3'
import threesNow from '@/data/viz/team-threes.json'
import threes2526 from '@/data/viz/team-threes-2025-26-regular.json'
import threes2526po from '@/data/viz/team-threes-2025-26-playoffs.json'
import threes2425 from '@/data/viz/team-threes-2024-25-regular.json'
import threes2324 from '@/data/viz/team-threes-2023-24-regular.json'
import { ThreesMap } from './ThreesMap'
import { TeamThreesScatter } from './TeamThreesScatter'
import fatigueNow from '@/data/viz/fatigue.json'
import fatigue2526 from '@/data/viz/fatigue-2025-26-regular.json'
import fatigue2425 from '@/data/viz/fatigue-2024-25-regular.json'
import fatigue2324 from '@/data/viz/fatigue-2023-24-regular.json'
import { FatigueMap } from './FatigueMap'
import type { FatigueFile } from '@/lib/fatigue'
import type { TeamThreesFile as TeamThreesTeamFile } from '@/lib/team-threes'
import type { TeamThreesFile } from '@/lib/threes'
import type { Late3File } from '@/lib/late3'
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
  if (name === 'late-down3') {
    const files = [late3Now, late3_2526, late3_2526po, late3_2425, late3_2324] as Late3File[]
    return (
      <LateDown3
        files={files}
        title="3点差で残り35秒、正解は時間で変わる"
        subtitle="残り25秒より前なら早い2点、それより後は3点。守る側のファウルは残り8秒から"
      />
    )
  }
  if (name === 'threes-map') {
    const files = [threesNow, threes2526, threes2526po, threes2425, threes2324] as TeamThreesFile[]
    return (
      <ThreesMap
        files={files}
        title="勝敗を分けるのは、3Pの本数ではなく成功率"
        subtitle="横（試投数の差）に動いても勝率はほとんど変わらず、縦（成功率の差）で決まる"
      />
    )
  }
  if (name === 'team-threes-scatter') {
    // レギュラーシーズンだけ（プレーオフは試合数が少なく、チームの成績にならない）
    const files = [threesNow, threes2526, threes2425, threes2324] as TeamThreesTeamFile[]
    return (
      <TeamThreesScatter
        files={files}
        title="3Pを多く打つチームが勝つわけではない"
        subtitle="1点＝1チームの1シーズン。本数と成功率は無関係で、勝率についてくるのは成功率"
      />
    )
  }
  if (name === 'fatigue-map') {
    const files = [fatigueNow, fatigue2526, fatigue2425, fatigue2324] as unknown as FatigueFile[]
    return (
      <FatigueMap
        files={files}
        title="疲れで落ちるのは3Pだけ。36分を超えると5ポイント下がる"
        subtitle="選手ごとのふだんの成功率と比べた差。ゴール下とミドルは、長く出ても落ちない"
      />
    )
  }
  return null
}
