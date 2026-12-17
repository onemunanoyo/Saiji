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

## 候補を探す

開発者が任意で使う。Python 環境を拡張機能に含めない。

```sh
python3 -m venv logs/dictionary-env
logs/dictionary-env/bin/python -m pip install -r tools/dictionary/requirements.txt
npm run dictionary:mine -- --python logs/dictionary-env/bin/python
npm run dictionary:mine -- --python logs/dictionary-env/bin/python 配信するな 死ね 引退し
```

引数は正規表現ではなく、調べたい表記そのもの。省略時は mine.mjs の起点語を使う。compare と同じ --repo と --ref を利用できる。該当投稿をローカルで Sudachi の分割モード A に渡し、原文の語形を保つ。各起点の初出を投稿ごとに一度だけ調べる。複数の起点に一致する投稿があるので合算しない。1,024 文字を超える該当投稿は解析を省き skipped に記録する。

出力先は Git 管理外の logs/dictionary-*/patterns.json。投稿の断片を含むため、ファイルは公開しない。hits はサービス・起点別の件数。results の top は「断片、投稿数、配信数、最多の1配信の件数」で、複数配信に現れた上位20件を載せる。

| feature | 確認する情報 |
|---|---|
| left / right | 直前・直後の最大3文字。対象や活用の続きを探す |
| suffix3@1 | 起点の末尾1文字と後続2文字。2〜4文字の各窓を生成する |
| morph | 起点末尾を含む語の前1語から後2語までの表層形 |
| pos | 同じ語の品詞と活用形 |

語が命令形に見えても、続く助動詞や条件節、別の語の一部である可能性がある。出現数で自動採用しない。例えば「配信するな」の直後の「ら」を確認し、「配信するなら」を残すテストを書く。

合成データで解析環境を検証するには `logs/dictionary-env/bin/python tools/dictionary/check_mining.py` を実行する。

## 同じ確認例を繰り返し採点する

初回の比較で作った review.json の label をローカルで記入する。group は採取時の遷移を記録している。判断は原文と [表示方針](FILTER_POLICY.md) に基づける。確認中に自動判定を正解として書き戻さない。

| label | 期待する表示 |
|---|---|
| `"attack"` | 標準で隠し、違反候補にする |
| `"preference"` | 選択式で隠す。違反に数えない |
| `"pass"` | 言語ルールをすべて有効にしても通す |
| `"?"` | 文脈が足りず保留 |
| `null` | 未確認 |

```sh
npm run dictionary:review -- logs/dictionary-XXXXXX/review.json
```

作業中のルールで再判定し、サービス別に「期待 → 実際」の件数を出す。mismatches は原文を含まない0始まりの配列位置。判断不能と未確認を採点から外し、採点対象が0件または不一致があれば終了コード1を返す。確認済みファイルは別名で保存し、次の改訂でも同じファイルで比較する。開発に使った例は独立の評価から外す。
