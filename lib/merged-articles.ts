/**
 * 統合した記事（同じ問いの記事が何本もあり、Google が1本しか登録しなかったため 2026-12 に1本にまとめた）。
 * 古い URL に来た人と検索エンジンは、残した記事へ恒久的に移す（next.config.ts の redirects）。
 * キー: 非公開にした記事の slug → 値: 残した記事の slug
 */
export const MERGED_ARTICLES: Record<string, string> = {
  // A. レブロン vs ジョーダン（4本 → 1本）
  'lebron-james-vs-michael-jordan-did-he-surpass-the-legend': 'lebron-james-vs-michael-jordan-goat-debate-2026',
  'lebron-james-vs-michael-jordan-finals-legacy': 'lebron-james-vs-michael-jordan-goat-debate-2026',
  'lebron-james-vs-michael-jordan-goat-debate-dominance-longevity': 'lebron-james-vs-michael-jordan-goat-debate-2026',
  'lebron-james-vs-michael-jordan-surpassed-legend': 'lebron-james-vs-michael-jordan-goat-debate-2026',
  // B. ドンチッチ53得点（ブレイザーズ戦）
  'luka-doncic-mvp-debate-lakers-trail-blazers-53-points': 'luka-doncic-53-points-lakers-trail-blazers-start-or-peak',
  // C. リーブス43点（ピストンズ戦）
  'lakers-title-contender-reaves-43-points-kessler-pistons': 'austin-reaves-43-points-lakers-pistons-analysis',
  // D. ドンチッチ43得点（サンズ戦）
  'luka-doncic-mvp-debate-lakers-suns-43-points': 'doncic-43-points-lakers-beat-suns-131-123',
}
