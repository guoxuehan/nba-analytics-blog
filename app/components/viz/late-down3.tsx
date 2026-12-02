'use client'

import late3Now from '@/data/viz/late-down3.json'
import late3_2526 from '@/data/viz/late-down3-2025-26-regular.json'
import late3_2526po from '@/data/viz/late-down3-2025-26-playoffs.json'
import late3_2425 from '@/data/viz/late-down3-2024-25-regular.json'
import late3_2324 from '@/data/viz/late-down3-2023-24-regular.json'
import { LateDown3 } from '../LateDown3'
import type { TeamThreesFile as TeamThreesTeamFile } from '@/lib/team-threes'
import type { Late3File } from '@/lib/late3'

/** :::viz late-down3 */
export default function LateDown3Viz() {
    const files = [late3Now, late3_2526, late3_2526po, late3_2425, late3_2324] as Late3File[]
    return (
      <LateDown3
        files={files}
        title="3点差で残り35秒、正解は時間で変わる"
        subtitle="残り25秒より前なら早い2点、それより後は3点。守る側のファウルは残り8秒から"
      />
    )
}
