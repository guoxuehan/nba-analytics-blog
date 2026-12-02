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
import { DecidedAt, DecidedAtData, earlyShare } from '../DecidedAt'

/** :::viz decided-at */
export default function DecidedAtViz() {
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
