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
import threesNow from '@/data/viz/team-threes.json'
import threes2526 from '@/data/viz/team-threes-2025-26-regular.json'
import threes2526po from '@/data/viz/team-threes-2025-26-playoffs.json'
import threes2425 from '@/data/viz/team-threes-2024-25-regular.json'
import threes2324 from '@/data/viz/team-threes-2023-24-regular.json'
import fatigueSummary from '@/data/viz/fatigue-summary.json'
import type { TeamThreesFile as TeamThreesTeamFile } from '@/lib/team-threes'
import { ComebackData, ComebackMap, lateDeficit } from '../ComebackMap'

/** :::viz comeback-map */
export default function ComebackMapViz() {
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
