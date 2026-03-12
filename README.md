# agent-title

Coding agent (Claude Code / Codex / Cursor) のセッションから terminal tab title を動的に更新する standalone CLI。

## Problem

複数の coding agent を VS Code terminal で並行利用すると、tab title が `node` や `codex-aarch64-app` のような低情報量な表示になり、どの tab がどのタスクか分からない。

## Solution

agent のセッション開始時に prompt を取得し、terminal tab title を更新する。

```
Before:  [node]  [node]  [codex-aarch64-app]
After:   [Claude: implement oauth callback]  [Claude: fix auth tests]  [Codex: backtest pnl drift]
```

resume や thread 切り替え時にも、そのセッションの最初の prompt に基づいて title が反映される。

---

## MVP Setup (VS Code + Claude Code)

### 1. Install

```sh
bun install
bun link    # `agent-title` コマンドをグローバルに使えるようにする
```

### 2. VS Code settings

VS Code が OSC escape sequence を tab title として解釈するよう設定する。

`settings.json`:
```json
{
  "terminal.integrated.tabs.title": "${sequence}"
}
```

### 3. Claude Code hook

Claude Code のセッション開始（最初の prompt 送信）時に agent-title を呼ぶ。

`~/.claude/settings.json`:
```json
{
  "hooks": {
    "UserPromptSubmit": [
      {
        "type": "command",
        "command": "agent-title ingest --source claude"
      }
    ]
  }
}
```

これで、Claude Code で prompt を送るたびに VS Code の terminal tab title が自動更新される。

### 4. 確認

```sh
agent-title doctor    # 環境診断 — title 書き込みが ok か確認
```

---

## Commands

### `ingest` — agent イベントを受け取り title を更新

```sh
# Claude Code hook から（stdin に JSON が pipe される）
agent-title ingest --source claude

# Codex の最新ローカル履歴から同期する場合
agent-title codex-sync

# Codex 互換 payload を直接渡す場合
agent-title ingest --source codex --payload '{"session_id":"t1","text":"backtest pnl drift"}'

# Cursor hook から
agent-title ingest --source cursor --payload '{"session_id":"c1","prompt":"ui polish"}'
```

## Codex について

2026-03-13 時点で、手元の Codex CLI には Claude Code / Cursor のような prompt-submit hook は見当たらないが、
`notify` では JSON payload がコマンドライン引数として渡される。

つまり、Codex では `notify` を使うのが現実的で、現在は 2 つの経路をサポートしている。

1. `agent-title ingest --source codex`
   Codex `notify` が渡す payload をそのまま ingest して title を更新する。
   `thread-id` と `cwd` が payload に含まれるので、他プロジェクトの並行 Codex セッションと混線しない。
2. `agent-title ingest --source codex --payload ...`
   外部 wrapper が Codex payload を直接渡せる場合はこちらを使う。
3. `agent-title codex-sync`
   `~/.codex/history.jsonl` を読む fallback。`CODEX_THREAD_ID` があればその thread を優先する。

Codex の turn 完了ごとに title を自動更新したい場合は `notify` を使う。

`notify` の最小設定例:

`~/.codex/config.toml`
```toml
notify = ["agent-title", "ingest", "--source", "codex"]
```

このリポジトリには同じ内容の参照スニペットを [`.codex/config.toml`](/Users/asumayamada/Private/agent-title/.codex/config.toml) に置いている。

**処理フロー:**
1. JSON payload を受け取る
2. source adapter で parse（field 名の差異を吸収）
3. session state を load → merge（`firstUserText` は初回のみ書き込み）
4. title を生成（`"Claude: implement oauth callback fix"`）
5. OSC escape sequence で terminal title を更新
6. state を save

**resume / thread 切り替え時の挙動:**
- 同じ `session_id` で再度 ingest → `firstUserText` は保持され、tab title は安定
- 異なる `session_id` で ingest → 新しいセッションの prompt で title が更新される

### `ls` — session 一覧

```sh
agent-title ls                      # 全 source、updatedAt 降順
agent-title ls --source claude      # Claude のみ
agent-title ls --json               # JSON 出力（jq / fzf と組み合わせ可能）
```

### `codex-sync` — 最新の Codex 履歴から title を同期

```sh
agent-title codex-sync
```

`~/.codex/history.jsonl` を読み、`CODEX_THREAD_ID` があればその thread の最新履歴から `Codex: ...` を再生成する。
`CODEX_THREAD_ID` がない場合は最新履歴を使う。Codex の `notify` から呼ぶ fallback 用。

### `doctor` — 環境診断

```sh
agent-title doctor
```

Runtime 情報、state file パス、TTY 検出、title 書き込みテスト、各 agent のセットアップ方法を表示する。

### `debug` — payload パース確認

```sh
echo '{"session_id":"abc","prompt":"test"}' | agent-title debug --source claude
```

agent が実際に送る payload の形式を確認するのに使う。

---

## How title is generated

```
Source prefix + first user prompt (sanitised, truncated)

例:
  Claude: implement oauth callback fix
  Codex: backtest pnl drift investigation
  Cursor: ui polish for agent dashboard
```

- `firstUserText`（最初の prompt）を優先 → セッションを通じて title が安定する
- 改行・制御文字は除去、連続空白は圧縮
- 最大長は設定可能（default: 60 chars）

## How OSC title reaches the terminal

Hook command は子プロセスとして起動されるため、stdout が pipe される場合がある。
agent-title は以下の順で書き込みを試みる:

1. `AGENT_TITLE_TTY` 環境変数（明示指定）
2. `stdout`（TTY に接続されている場合）
3. `/dev/tty`（controlling terminal — hook command でも到達する）

## State

```
~/.cache/agent-title/state.json
```

全 source の session が `"<source>:<sessionId>"` をキーとして保存される。

## Architecture

```
src/
  cli.ts                # CLI entrypoint — コマンドルーティング
  core/
    types.ts            # SessionState, AdapterResult, TitleConfig
    store.ts            # state.json の読み書き + session merge
    normalize.ts        # adapter result → state へのマージ + title 生成
    title.ts            # title 生成 (pure functions)
    osc.ts              # OSC escape sequence → terminal 書き込み
  adapters/
    claude.ts           # Claude Code hook payload パーサ
    codex.ts            # Codex CLI payload パーサ
    cursor.ts           # Cursor (degraded mode)
    index.ts            # adapter dispatch
  commands/
    codex-sync.ts       # Codex の最新履歴から title を同期
    ingest.ts           # ingest コマンド — メインパイプライン
    ls.ts               # session 一覧
    doctor.ts           # 環境診断
```

## Environment variables

| Variable | Description |
|----------|-------------|
| `AGENT_TITLE_TTY` | title 書き込み先 TTY を明示指定 |
| `AGENT_TITLE_DEBUG` | stderr に debug ログを出力 |

## License

MIT
