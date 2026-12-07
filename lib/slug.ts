/**
 * 記事の slug として正しい形（英小文字・数字をハイフンでつないだもの）。
 * サイト・管理画面・公開スクリプトで共通に使う（スクリプトからも読めるよう、パスの別名は使わない）
 */
export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/

export function isValidSlug(slug: string | null | undefined): slug is string {
  return typeof slug === 'string' && SLUG_PATTERN.test(slug)
}
