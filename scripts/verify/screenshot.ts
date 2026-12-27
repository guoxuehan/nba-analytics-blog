/**
 * verify-article.ts --preview で書き出した本文プレビュー（DIR/<slug>.html）を、スマホ幅で撮る
 * 使い方: npx tsx scripts/verify/screenshot.ts <DIR>
 * 出力: DIR/<slug>.png（ページ全体）。CI は成果物（article-preview）として残す
 */
import * as fs from 'fs'
import * as path from 'path'
import { pathToFileURL } from 'url'
import { chromium } from '@playwright/test'

async function main() {
  const dir = process.argv[2]
  if (!dir || !fs.existsSync(dir)) {
    console.log('プレビューがありません')
    return
  }
  const pages = fs.readdirSync(dir).filter((f) => f.endsWith('.html'))
  const browser = await chromium.launch()
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })
  for (const file of pages) {
    const page = await context.newPage()
    await page.goto(pathToFileURL(path.resolve(dir, file)).href)
    const out = path.join(dir, file.replace(/\.html$/, '.png'))
    await page.screenshot({ path: out, fullPage: true })
    console.log(`📸 ${out}`)
    await page.close()
  }
  await browser.close()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
