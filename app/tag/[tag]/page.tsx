import { permanentRedirect } from 'next/navigation'
import { tagPath } from '@/lib/tag-url'

// 旧URL（/tag/<日本語のタグ>）。タグの一覧は /tags/<key> に移した（lib/tag-url.ts）。
// 日本語のパスのページをキャッシュすると Vercel で配信時に落ちるため、ここはキャッシュせずに転送だけする
export const dynamic = 'force-dynamic'

export default async function OldTagPage({ params }: { params: Promise<{ tag: string }> }) {
  const { tag } = await params
  let decoded = tag
  try {
    decoded = decodeURIComponent(tag)
  } catch {
    // そのまま使う
  }
  permanentRedirect(tagPath(decoded))
}
