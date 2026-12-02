'use client'

import fatigueSummary from '@/data/viz/fatigue-summary.json'
import { FatigueMap } from '../FatigueMap'
import type { FatigueSummary } from '@/lib/fatigue'
import type { TeamThreesFile as TeamThreesTeamFile } from '@/lib/team-threes'

/** :::viz fatigue-map */
export default function FatigueMapViz() {
    return (
      <FatigueMap
        summary={fatigueSummary as FatigueSummary}
        title="疲れで落ちるのは3Pだけ。36分を超えると5ポイント下がる"
        subtitle="選手ごとのふだんの成功率と比べた差。ゴール下とミドルは、長く出ても落ちない"
      />
    )
}
