/**
 * 🙈 記事を非公開にする（newsroom-publish.yml の unpublish）
 * 使い方: SLUGS="slug-a slug-b" npx tsx scripts/newsroom/unpublish.ts
 * 公開キーでは記事を書き換えられないので、Edge Function 経由（GitHub の OIDC で認証。id-token: write が要る）
 */
import { createWriteClient } from '../../lib/supabase-write'

async function main() {
  const sb = createWriteClient()
  let failed = 0
  for (const slug of (process.env.SLUGS ?? '').split(/\s+/).filter(Boolean)) {
    const { data, error } = await sb
      .from('articles')
      .update({ published: false, updated_at: new Date().toISOString() })
      .eq('slug', slug)
      .select('slug, published')
    if (error || !data?.length) {
      console.error(`❌ ${slug}: ${error?.message ?? '記事が見つからないか、更新が許可されていません'}`)
      failed++
    } else {
      console.log(`🙈 非公開: ${slug}（published=${data[0].published}）`)
    }
  }
  process.exit(failed ? 1 : 0)
}

main().catch((err) => {
  console.error('❌ 非公開:', err instanceof Error ? err.message : err)
  process.exit(1)
})
