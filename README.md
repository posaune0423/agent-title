# agent-title

Coding agent (Claude Code / Codex / Cursor) のセッションから terminal tab title を動的に更新する standalone CLI。

## Problem

複数の coding agent を VS Code terminal で並行利用すると、tab title が `node` や `codex-aarch64-app` のような低情報量な表示になり、どの tab がどのタスクか分からない。

## Solution

agent の hook / notify event を受けて session data を解決し、terminal tab title を更新する。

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

# Codex SessionStart / notify から
agent-title ingest --source codex

# Codex 互換 payload を直接渡す場合
agent-title ingest --source codex --payload '{"session_id":"t1","text":"backtest pnl drift"}'

# Cursor hook から
agent-title ingest --source cursor --payload '{"session_id":"c1","prompt":"ui polish"}'
```

## Codex について

Codex では project-local の `SessionStart` hook で `agent-title` を呼び、`agent-title` 側で `~/.codex/history.jsonl` と `~/.codex/sessions/**/*.jsonl` を読んで title に必要な情報を補完する。

`SessionStart` 直後は prompt が payload に無いことがあるため、`agent-title ingest --source codex` は `session_id` / `cwd` / `transcript_path` を手掛かりに rollout JSONL を解決して title を作る。まだ user message が見つからない間は `Codex: new thread` を出し、turn 完了後の更新は `notify` でも同じ `ingest` 経路を使える。

project-local `.codex/config.toml`
```toml
notify = ["agent-title", "ingest", "--source", "codex"]

[features]
codex_hooks = true
```

project-local `.codex/hooks.json`
```json
{
  "hooks": {
    "SessionStart": [
      {
        "matcher": "^(startup|resume)$",
        "hooks": [
          {
            "type": "command",
            "command": "agent-title ingest --source codex"
          }
        ]
      }
    ]
  }
}
```

このリポジトリには同じ内容の参照スニペットを [`.codex/config.toml`](/Users/asumayamada/Private/agent-title/.codex/config.toml) と [`.codex/hooks.json`](/Users/asumayamada/Private/agent-title/.codex/hooks.json) に置いている。

**処理フロー:**
1. JSON payload を受け取る
2. source adapter で parse（field 名の差異を吸収）
3. Codex `SessionStart` ならローカルの history / rollout JSONL から session data を補完
4. session state を load → merge（`firstUserText` は初回のみ書き込み）
5. title を生成（`"Claude: implement oauth callback fix"`）
6. OSC escape sequence で terminal title を更新
7. state を save

**resume / thread 切り替え時の挙動:**
- 同じ `session_id` で再度 ingest → `firstUserText` は保持され、tab title は安定
- 異なる `session_id` で ingest → 新しいセッションの prompt で title が更新される

### `ls` — session 一覧

```sh
agent-title ls                      # 全 source、updatedAt 降順
agent-title ls --source claude      # Claude のみ
agent-title ls --json               # JSON 出力（jq / fzf と組み合わせ可能）
```

### `codex-sync` — 手動でローカルの Codex session data から title を再同期

```sh
agent-title
agent-title codex-sync
```

通常運用では Codex の `SessionStart` hook / `notify` から `agent-title ingest --source codex` を呼ぶ。
`codex-sync` は手動復旧や debug 用で、`~/.codex/history.jsonl` と `~/.codex/sessions/**/*.jsonl` を読み直して title を再生成する。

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
- 最大長は設定可能（default: 16 chars）

## How OSC title reaches the terminal

Hook command は子プロセスとして起動されるため、stdout が pipe される場合がある。
agent-title は以下の順で書き込みを試みる:

1. `AGENT_TITLE_TTY` 環境変数（明示指定）
2. `stdout`（TTY に接続されている場合）
3. 親プロセスの TTY（`ps` で解決）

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
