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
import { ScoringClock, ScoringClockData } from '../ScoringClock'

/** :::viz scoring-clock */
export default function ScoringClockViz() {
    return (
      <ScoringClock
        data={scoringClock as ScoringClockData}
        title="ブザー前の15秒に、点が集まる"
        subtitle="今季の全得点を、入った時刻（15秒ごと）に積み上げた。時計の1周＝試合の48分"
      />
    )
}
