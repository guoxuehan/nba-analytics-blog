/**
 * 選手の生年月日: 疲労とシュートの集計（data/viz/fatigue*.json）に出てくる選手の生年月日を ESPN から取り、
 * data/viz/player-ages.json（選手ID → 生年月日）に保存する。年齢別の分析（36分超の3Pの落ち込みは年齢で違うか）に使う。
 * すでに保存した選手は取り直さない
 * 使い方: npx tsx scripts/viz/fetch-player-ages.ts
 */
import * as fs from 'fs'
import * as path from 'path'

const VIZ_DIR = path.join(process.cwd(), 'data', 'viz')
const OUT = path.join(VIZ_DIR, 'player-ages.json')
const HEADERS = { 'User-Agent': 'Mozilla/5.0 (compatible; court-vision-stats/1.0)' }

async function dob(id: string): Promise<string | null> {
  const urls = [
    `https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/${id}`,
    `https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/athletes/${id}`,
  ]
  for (const url of urls) {
    try {
      const res = await fetch(url, { headers: HEADERS })
      if (!res.ok) continue
      const j = (await res.json()) as { athlete?: { dateOfBirth?: string }; dateOfBirth?: string }
      const d = j.athlete?.dateOfBirth ?? j.dateOfBirth
      if (d) return d.slice(0, 10)
    } catch {
      /* 次の URL を試す */
    }
  }
  return null
}

async function main() {
  const ids = new Set<string>()
  for (const f of fs.readdirSync(VIZ_DIR).filter((f) => /^fatigue(-\d{4}-\d{2}-[a-z]+)?\.json$/.test(f))) {
    const d = JSON.parse(fs.readFileSync(path.join(VIZ_DIR, f), 'utf-8')) as { cells?: Record<string, number[]> }
    for (const k of Object.keys(d.cells ?? {})) ids.add(k.split('|')[0])
  }
  const ages: Record<string, string | null> = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf-8')) : {}
  const todo = [...ids].filter((id) => !(id in ages))
  console.log(`🎂 選手 ${ids.size}人 / 未取得 ${todo.length}人`)
  let found = 0
  for (const id of todo) {
    ages[id] = await dob(id)
    if (ages[id]) found++
    await new Promise((r) => setTimeout(r, 120))
  }
  fs.writeFileSync(OUT, JSON.stringify(ages) + '\n', 'utf-8')
  console.log(`🎂 取得 ${found}/${todo.length}人。見本: ${JSON.stringify(Object.entries(ages).slice(0, 3))}`)
}

main().catch((err) => {
  console.error('❌', err instanceof Error ? err.message : err)
  process.exit(1)
})
