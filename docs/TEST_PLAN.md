# v2 受け入れテスト計画案

## 最初の合格条件

「BAD」を隠す設定で、見ている人には「こんにちは」が届き、「BAD」は一瞬も見えないこと。両方とも見えない状態を正常動作として合格させない。以下は v2 の目標であり、試験済みの結果ではない。

1. 拡張を読み込んだ独立プロファイルで、最初の HTML に既にある投稿、後から届く投稿、表示済みの行が書き換わる投稿を試す。実サイトへの送信は行わない。
2. ナビゲーション前から計測を用意する。初回描画、フレーム生成、シーク、行の再利用、設定変更、再接続の前後で、禁止したテスト文字列の表示状態を描画のたびに記録する。ページ本体と別フレームの両方を見る。
3. 判定前・遮断対象の露出が 1 回でもあれば失敗。表示可能な投稿についても到着から表示までの時間、欠落数、順番を記録する。許容する遅延や欠落は [要件](REQUIREMENTS.md) の回答に合わせる。
4. フレーム単位の観測は実際の画面出力の完全な証明にはならない。最初から撮影した画面記録と照合し、初期化より前の空白期間、複製された許可状態、親の可視性も点検する。計測開始が遅れたケースは未検証と記録する。
5. 小さな違反例でも前後の操作と期待結果を再現シナリオに残す。実サイトの確認は合成ページの結果と分け、サイト・表示面・ブラウザ・日付・未確認の条件を記載する。

## 表示面ごとの検証

| 表示面 | 操作 | 判定に使う観察結果 |
|---|---|---|
| YouTube ライブ・別窓 | 直接開く、埋め込み欄の遅延出現・交換、別窓で開く | 初回露出、別窓での遮断、動画再生への影響 |
| YouTube 録画と通常コメント | 同時に開く、返信を展開、親を削除、巻き戻す | 両方の欄に正しい設定、投稿の重複なし、無関係な返信への影響 |
| Twitch ライブ | 1 件ずつ、同時 30 件、処理限界を超える連続投稿、再接続 | 露出、表示遅延、欠落、違反回数、処理終了後の復帰 |
| Twitch 録画 | 一時停止、シーク、同じ行の再利用、別動画へ移動 | 別投稿と再表示の区別、旧動画からの持ち越し |
| 全体 | フィルター切り替え、設定保存、移行失敗、想定外の構造 | 許可の取り消し、元のサイト表示への復旧、未判定時の挙動 |

## 既存 Issue から引き継ぐ事例

[既存の Issue](https://github.com/onemunanoyo/Saiji/issues) の現象を次のように分類する。v1 の修正状況と v2 の合格状況は分ける。

| Issue | v2 で検証すること |
|---|---|
| [#84](https://github.com/onemunanoyo/Saiji/issues/84)、[#85](https://github.com/onemunanoyo/Saiji/issues/85)、[#86](https://github.com/onemunanoyo/Saiji/issues/86) | 著者が先に変わる場合、同一 ID の再生成、通常欄で異なる ID の同文を区別する |
| [#87](https://github.com/onemunanoyo/Saiji/issues/87) | 同名ユーザーへの適用が、合意した範囲を越えない。同名だけで異なる確定 ID の違反を合算しない |
| [#88](https://github.com/onemunanoyo/Saiji/issues/88)、[#93](https://github.com/onemunanoyo/Saiji/issues/93) | 単独のコメント、親タグのないチャット、ミュートボタンと実際の適用範囲の一致 |
| [#89](https://github.com/onemunanoyo/Saiji/issues/89)、[#90](https://github.com/onemunanoyo/Saiji/issues/90) | 入れ子の本文、表示される空白、後付けの本文属性を正しく読み取る |
| [#91](https://github.com/onemunanoyo/Saiji/issues/91)、[#99](https://github.com/onemunanoyo/Saiji/issues/99) | 仮 ID の確定や、前の一覧が残ったままの画面遷移で非表示件数を増やさない |
| [#92](https://github.com/onemunanoyo/Saiji/issues/92)、[#98](https://github.com/onemunanoyo/Saiji/issues/98) | 日本語ハンドルの旧設定、保存完了前に打ち始めた次の下書きを保護する |
| [#94](https://github.com/onemunanoyo/Saiji/issues/94)、[#95](https://github.com/onemunanoyo/Saiji/issues/95)、[#96](https://github.com/onemunanoyo/Saiji/issues/96) | AI 固有の画面と判定処理が配布物にないことを確認。行の再利用と解除時の復元は通常ルールでも検証する |
| [#97](https://github.com/onemunanoyo/Saiji/issues/97) | 送信ロックはサイト側の送信処理が始まる前に働く。最終的なキーイベントの状態だけで合否を決めない |

既存の [再現プレイヤー](../tools/chat-flow.mjs) と [ブラウザテスト](../tools/chat-smoke.mjs) を出発点とする。現行テストの成功だけで v2 の表示前遮断を証明したことにはしない。
