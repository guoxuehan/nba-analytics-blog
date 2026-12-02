'use client'

import threesNow from '@/data/viz/team-threes.json'
import threes2526 from '@/data/viz/team-threes-2025-26-regular.json'
import threes2425 from '@/data/viz/team-threes-2024-25-regular.json'
import threes2324 from '@/data/viz/team-threes-2023-24-regular.json'
import { TeamThreesScatter } from '../TeamThreesScatter'
import type { TeamThreesFile as TeamThreesTeamFile } from '@/lib/team-threes'

/** :::viz team-threes-scatter */
export default function TeamThreesScatterViz() {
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
