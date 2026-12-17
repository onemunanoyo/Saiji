# 辞書の変更を実データで確認する

ルートから Node.js 20 以降、Git、`npm run ci:safe` で導入した開発依存を使う。公開リポジトリや CI に投稿を持ち込まない。CI は合成例で比較ロジックを検証する。

## 変更の前後を比較する

[JP-Livestream-Chat](https://huggingface.co/datasets/j-llm/JP-Livestream-Chat) の利用可能なローカル Git リポジトリを指定する。既定値は `logs/analysis/data.git`。通常のクローンではその中の `.git` を指定する。ルートの streams.jsonl と各配信の comments をコミットから直接読み、申告件数と照合する。LFS ポインタだけの場合は実データが必要。

```sh
npm run dictionary:compare -- --base v2 --ref HEAD
npm run dictionary:compare -- --base v2 --sample 30
```

- `--base` は信頼する Saiji のコミットかブランチ（既定は HEAD）。その時点と作業中の src/shared/rules.ts を実行する。比較先のルールは単一モジュールで型以外の import がないことが前提。
- `--repo` と `--ref` は対象データの Git ディレクトリとリビジョン。結果にデータのコミットと判定コードの SHA-256 が残る。
- 各投稿に個人 NG を指定せず、追加の日本語ルールも有効にして判定する。現行の優先順で attack は初期設定で遮断、preference は追加設定だけで遮断、pass は通過。スパムや追放、DOM の挙動は別試験。attack と preference の間の変更にも注意する。
- `logs/dictionary-*/report.json` はサービス別の遷移表。投稿数、配信数、配信者名の数、最多の配信者名に集中した件数を出す。配信者名は同一人物の保証がない。投稿の原文は既定で保存しない。
- `--sample 30` のように指定した場合に限り、各遷移から最大30件を固定シードの貯水池抽出で review.json に保存する。未変化の通過群も含む。確認後は削除し、原文・配信情報を Git、Issue、公開資料へ転記しない。

## 採用判断

一致数は正解数を示さない。初期遮断への昇格例と通過に戻る例を優先して確認する。話者、対象、述語、引用、否定、自己言及、ゲームの実況を確認し、判断不能を分ける。反例は別の合成文に置き換えて tests/rules.test.mjs に追加する。偏りのある抽出結果から全体の精度を計算しない。
