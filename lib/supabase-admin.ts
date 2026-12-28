import type { SupabaseClient } from '@supabase/supabase-js'
import { createWriteClient } from './supabase-write'

// 管理画面の操作（記事の編集・削除、お問い合わせ・コメントの管理、画像のアップロード）。
// 公開キーではできないので、Edge Function「db-write」を通す（lib/supabase-write.ts）。
// サーバー側（Server Action・Route Handler）だけで使う
export function getSupabaseAdmin(): SupabaseClient {
  return createWriteClient()
}
