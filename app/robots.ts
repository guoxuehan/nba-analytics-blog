import type { MetadataRoute } from 'next'
import { SITE_URL } from '@/lib/constants'

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      // /api/og（記事のタイトル画像）は、検索結果や構造化データの画像として Google に読ませる
      allow: ['/', '/api/og'],
      disallow: ['/admin/', '/api/', '/no-track'],
    },
    // Google ニュース用サイトマップも案内する（直近2日の記事だけを載せたもの）
    sitemap: [`${SITE_URL}/sitemap.xml`, `${SITE_URL}/news-sitemap.xml`],
  }
}
