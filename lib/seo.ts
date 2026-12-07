import type { Metadata } from 'next'
import { SITE_URL } from '@/lib/constants'

/**
 * ページの alternates（自分自身を指す canonical と RSS）。
 * canonical がないと、Search Console で「重複しています。ユーザーにより正規ページとして選択されていません」になる。
 * alternates はレイアウトの値を丸ごと上書きするため、RSS もここで指定し直す
 */
export function pageAlternates(path: string): Metadata['alternates'] {
  const p = path === '/' || path === '' ? '' : path.startsWith('/') ? path : `/${path}`
  return {
    canonical: `${SITE_URL}${p}`,
    types: { 'application/rss+xml': `${SITE_URL}/feed.xml` },
  }
}
