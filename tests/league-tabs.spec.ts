import { test, expect } from '@playwright/test'

// スマホ幅で、ヘッダー下の NBA / NFL 切り替えタブが出て、いまのページのタブが選ばれていること
test.describe('リーグ切り替えタブ（スマホ）', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  const cases = [
    { path: '/', active: 'すべて' },
    { path: '/nba', active: 'NBA' },
    { path: '/category/tactics', active: 'NBA' },
    { path: '/category/nfl', active: 'NFL' },
  ]

  for (const { path, active } of cases) {
    test(`${path} で「${active}」が選ばれていること`, async ({ page }) => {
      const res = await page.goto(path)
      expect(res?.status()).toBe(200)
      const tabs = page.getByRole('navigation', { name: 'リーグの切り替え' })
      await expect(tabs).toBeVisible()
      await expect(tabs.getByRole('link')).toHaveCount(3)
      await expect(tabs.locator('a[aria-current="page"]')).toHaveText(active)
    })
  }

  test('PC幅では出ないこと', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/')
    await expect(page.getByRole('navigation', { name: 'リーグの切り替え' })).toBeHidden()
  })
})
