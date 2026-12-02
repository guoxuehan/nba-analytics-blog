'use client'

import threesNow from '@/data/viz/team-threes.json'
import threes2526 from '@/data/viz/team-threes-2025-26-regular.json'
import threes2526po from '@/data/viz/team-threes-2025-26-playoffs.json'
import threes2425 from '@/data/viz/team-threes-2024-25-regular.json'
import threes2324 from '@/data/viz/team-threes-2023-24-regular.json'
import { ThreesMap } from '../ThreesMap'
import type { TeamThreesFile as TeamThreesTeamFile } from '@/lib/team-threes'
import type { TeamThreesFile } from '@/lib/threes'

/** :::viz threes-map */
export default function ThreesMapViz() {
    const files = [threesNow, threes2526, threes2526po, threes2425, threes2324] as TeamThreesFile[]
    return (
      <ThreesMap
        files={files}
        title="勝敗を分けるのは、3Pの本数ではなく成功率"
        subtitle="横（試投数の差）に動いても勝率はほとんど変わらず、縦（成功率の差）で決まる"
      />
    )
}
