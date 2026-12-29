"""PreToolUse hook の部品: 実機か OS のキー設定を変えるコマンドを見つける。

AGENTS.md の「実機操作の安全性」に挙げた操作のうち、シェルから実行するものを対象にする。
見つけたコマンドは bash_guard.py が利用者の承認待ちにする。
変数や自作のスクリプトを経由した呼び出しと、Web UI の Apply は読まない。
うっかりを止めるもので、権限の境界ではない。
hook は macOS 標準の Python 3.9 でも動くため、部品も 3.9 で読める書き方にする。
"""

from __future__ import annotations

import os
import shlex

from shell_words import MAX_DEPTH, SEPARATOR_CHARS, SHELL_C, SHELLS, command_start, segments, strip_heredocs

# keysync の CLI に届く入口。後ろの語の並びで操作を見分ける。
CLI_HEADS = {"just", "pnpm", "npm", "npx", "tsx", "keysync", "main.ts"}
CLI_WRITES = (
    ("mac", "apply"),
    ("linux", "apply"),
    ("cornix", "apply"),
    ("use",),
    ("mac", "service", "install"),
    ("mac", "service", "restart"),
)
LAUNCHCTL_WRITES = {"bootstrap", "bootout", "kickstart", "load", "unload", "enable", "disable", "kill"}
# レシピを実行せず、中身を見せるだけの just のフラグ。
JUST_READ_ONLY = {"--show", "-s", "--dry-run", "-n", "--list", "-l", "--summary", "--evaluate"}
# 引数に取ったスクリプトを起動するもの。最初のフラグでない語から読み直す。
RUNNERS = {"node"}
# 複合文の先頭に来て、後ろにコマンドが続く語。
SHELL_KEYWORDS = {"if", "then", "elif", "else", "while", "until", "do", "{", "!"}

MESSAGE = (
    "このコマンドは実機か OS のキー設定を変えます（AGENTS.md の「実機操作の安全性」）。\n"
    "差分と手順を示し、この操作を名指しした利用者の承認を得てから実行してください。\n"
)


def _cli_writes(args: list[str]) -> bool:
    words = [arg for arg in args if not arg.startswith("-")]
    return any(
        tuple(words[start : start + len(write)]) == write for write in CLI_WRITES for start in range(len(words))
    )


def _needs_approval(head: str, args: list[str]) -> bool | None:
    """承認が要るなら真、要らないなら偽、中のコマンドを読み進めるなら None を返す。"""
    if head in CLI_HEADS:
        if head == "just" and args and args[0] in JUST_READ_ONLY:
            return False
        return _cli_writes(args)
    if head == "install.sh":
        return True
    if head == "nix" and any(arg.endswith("#install") for arg in args):
        return True
    if head == "launchctl":
        return bool(args) and args[0] in LAUNCHCTL_WRITES and any("keysync" in arg for arg in args)
    return None


def _scan_segment(words: list[str], depth: int) -> bool:
    while words and words[0] in SHELL_KEYWORDS:
        words = words[1:]
    index = command_start(words)
    if index >= len(words) or depth > MAX_DEPTH:
        return False
    head, args = os.path.basename(words[index]), words[index + 1 :]
    found = _needs_approval(head, args)
    if found is not None:
        return found
    if head == "eval":
        return _scan(" ".join(args), depth + 1)
    if head == "nix":
        # `nix develop -c <コマンド>`。
        for position, arg in enumerate(args):
            if arg in ("-c", "--command", "--"):
                rest = args[position + 1 :]
                return _scan(rest[0] if len(rest) == 1 else shlex.join(rest), depth + 1)
        return False
    if head in SHELLS:
        for position, arg in enumerate(args[:-1]):
            if SHELL_C.match(arg):
                return _scan(args[position + 1], depth + 1)
    if head in SHELLS or head in RUNNERS:
        for position, arg in enumerate(args):
            if not arg.startswith("-"):
                return _scan_segment(args[position:], depth + 1)
    return False


def _open_quote(line: str, quote: str | None) -> str | None:
    """行頭で開いている引用から始めて、行末で開いたままの引用を返す。"""
    index = 0
    while index < len(line):
        char = line[index]
        if quote == "'":
            quote = None if char == "'" else quote
        elif char == "\\":
            index += 1
        elif quote == '"':
            quote = None if char == '"' else quote
        elif char in "'\"":
            quote = char
        elif char == "#" and (index == 0 or line[index - 1].isspace() or line[index - 1] in SEPARATOR_CHARS):
            return None
        index += 1
    return quote


def _logical_lines(command: str) -> list[str]:
    """引用が閉じるまで行をつなぐ。

    引用の中の行（commit や Issue の本文）をコマンドと読み違えず、複数行の引数も 1 語で読む。
    最後まで閉じないときは、開いた行から後ろを 1 行ずつ読む。
    """
    result: list[str] = []
    pending: list[str] = []
    quote = None
    for line in strip_heredocs(command).split("\n"):
        quote = _open_quote(line, quote)
        pending.append(line)
        if quote is None:
            result.append("\n".join(pending))
            pending = []
    return result + pending


def _scan(command: str, depth: int) -> bool:
    for line in _logical_lines(command):
        try:
            parts = segments(line)
        except ValueError:
            continue
        if any(_scan_segment(words, depth) for words in parts):
            return True
    return False


def blocked(command: str) -> bool:
    return _scan(command, 0)
