'use client'

import possessions from '@/data/viz/possessions.json'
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
