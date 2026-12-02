'use client'

import decidedAt from '@/data/viz/decided-at.json'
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
