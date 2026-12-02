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
import { PossessionData, PossessionOutcomes } from '../PossessionOutcomes'

/** :::viz possession-outcomes */
export default function PossessionOutcomesViz() {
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
