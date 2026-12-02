'use client'

import comeback from '@/data/viz/comeback.json'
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
