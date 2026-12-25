#!/usr/bin/env python3
"""PreToolUse hook の入口: AI がシェルで実行するコマンドを、実行前に検査する。

- nix の `path:` 参照（nix_path_guard.py）と、Git hook の迂回や履歴の破壊（git_guard.py）は拒否する。
- 実機か OS のキー設定を変えるコマンド（device_guard.py）は、利用者の承認待ちにする。
  承認待ちを扱えない host（Codex）では `--deny` を付けて起動し、拒否する。
"""

import json
import sys

import device_guard
import git_guard
import nix_path_guard


def main(argv: list[str]) -> int:
    try:
        command = json.load(sys.stdin).get("tool_input", {}).get("command", "")
    except (ValueError, AttributeError):
        return 0
    if not isinstance(command, str):
        return 0
    for guard in (nix_path_guard, git_guard):
        if guard.blocked(command):
            sys.stderr.write(guard.MESSAGE)
            return 2
    if device_guard.blocked(command):
        if "--deny" in argv:
            sys.stderr.write(device_guard.MESSAGE + "この環境では AI は実行できません。コマンドを利用者に渡してください。\n")
            return 2
        decision = {
            "hookEventName": "PreToolUse",
            "permissionDecision": "ask",
            "permissionDecisionReason": device_guard.MESSAGE,
        }
        print(json.dumps({"hookSpecificOutput": decision}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
