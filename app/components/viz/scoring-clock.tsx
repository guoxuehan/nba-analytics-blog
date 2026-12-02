'use client'

import scoringClock from '@/data/viz/scoring-clock.json'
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
