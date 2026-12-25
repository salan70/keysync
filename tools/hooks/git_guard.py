"""PreToolUse hook の部品: Git hook の迂回と、履歴を壊す操作を実行前に拒否する。

拒否するもの:
- `--no-verify`、`git commit -n`、`SKIP=...`、`PRE_COMMIT_ALLOW_NO_CONFIG=...`、`core.hooksPath` の上書き（`git -c`、`git config`）、`GIT_CONFIG_PARAMETERS`、`GIT_CONFIG_COUNT`
- `pre-commit uninstall`
- `git push` の `--force`、`-f`、`--force-with-lease`、`+<refspec>`、`--mirror`、`--all`
- main の削除（`git push origin :main`、`--delete main`）
- `git reset --hard`
- `git add .`、`git add -A`（パスを指定しない一括 stage）

main への通常の push は許す（AGENTS.md の「ブランチ戦略」）。
引用の中の文字列と heredoc の本文は実行されないため、拒否の対象にしない。
入口は bash_guard.py で、起動を 1 回にするためそこから呼ぶ。
"""

import os
import re

from shell_words import MAX_DEPTH, SHELL_C, SHELLS, command_start, segments, strip_heredocs

BYPASS_ENV = {
    "SKIP",
    "PRE_COMMIT_ALLOW_NO_CONFIG",
    "GIT_CONFIG_PARAMETERS",
    "GIT_CONFIG_COUNT",
}
HOOKED_SUBCOMMANDS = {"commit", "push", "merge", "rebase", "am", "cherry-pick", "revert"}
PROTECTED_BRANCHES = {"main"}
# git の前置きオプションのうち、値を別の語に取るもの。
GIT_VALUE_FLAGS = {"-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--super-prefix"}
# サブコマンドの引数のうち、値を別の語に取るもの。値の中身はフラグとして読まない。
ARG_VALUE_FLAGS = {
    "-m", "--message", "-F", "--file", "-C", "-c", "--reuse-message", "--reedit-message",
    "--author", "--date", "-t", "--template", "--cleanup", "-S", "--gpg-sign", "-o",
    "--push-option", "--repo", "--receive-pack", "--exec",
}
SHORT_VALUE_CHARS = set("mFCctSo")
FORCE_FLAGS = {"--force", "--force-with-lease", "--force-if-includes"}
BULK_PATHSPECS = {".", "./", ":/", "*"}

MESSAGE = (
    "次の操作は禁止です。\n"
    "- pre-commit の迂回（--no-verify、SKIP=、core.hooksPath の上書き、pre-commit uninstall など）\n"
    "- git push の force、--mirror、--all、main の削除\n"
    "- git reset --hard\n"
    "- git add . と git add -A（パスを明示して stage する）\n"
    "hook が失敗したら原因を直してから、通常のコマンドをやり直してください。\n"
    "変更を捨てたいときは git restore か git switch を使います。\n"
    "規則は AGENTS.md の「コミットと push」にあります。\n"
)


def _short_flags(arg: str) -> tuple[set[str], bool]:
    """`-nm` のような短いフラグの束を、立っているフラグと、末尾が値を取るかで返す。"""
    flags = set()
    for position, char in enumerate(arg[1:]):
        flags.add(char)
        if char in SHORT_VALUE_CHARS:
            return flags, position == len(arg) - 2
    return flags, False


def _push_destination(refspec: str) -> str:
    """refspec の push 先のブランチ名。`+src:refs/heads/dst` なら `dst`。"""
    destination = refspec.lstrip("+").rsplit(":", 1)[-1]
    return destination.removeprefix("refs/heads/")


# `git config` の読み取り専用のフラグと、値を変えるフラグ。
CONFIG_READ_FLAGS = {"--get", "--get-all", "--get-regexp", "--get-urlmatch", "--list", "-l"}
CONFIG_WRITE_FLAGS = {"--unset", "--unset-all", "--add", "--replace-all", "--edit", "-e", "--rename-section", "--remove-section"}


def _config_sets_hookspath(args: list[str]) -> bool:
    """`git config` が core.hooksPath を変えうれば真。値を読むだけの形は許す。"""
    if not any("core.hookspath" in word.lower() for word in args):
        return False
    flags = {word.split("=", 1)[0] for word in args if word.startswith("-")}
    if flags & CONFIG_WRITE_FLAGS:
        return True
    if flags & CONFIG_READ_FLAGS:
        return False
    # フラグがなければ、名前だけの `git config core.hooksPath` は読み取り。値がつけば設定になる。
    positionals = [word for word in args if not word.startswith("-")]
    return [word.lower() for word in positionals] != ["core.hookspath"]


def _git_blocked(args: list[str]) -> bool:
    index = 0
    while index < len(args):
        arg = args[index]
        if arg in ("-c", "-C") or arg.split("=", 1)[0] in GIT_VALUE_FLAGS:
            if arg == "-c" and index + 1 < len(args) and args[index + 1].lower().startswith("core.hookspath"):
                return True
            index += 1 if "=" in arg else 2
            continue
        if arg.lower().startswith("-ccore.hookspath"):
            return True
        if arg.startswith("-"):
            index += 1
            continue
        break
    if index >= len(args):
        return False
    sub, rest = args[index], args[index + 1 :]
    if sub == "reset":
        return "--hard" in rest
    if sub == "config":
        return _config_sets_hookspath(rest)
    if sub not in HOOKED_SUBCOMMANDS and sub != "add":
        return False
    flags_seen: set[str] = set()
    positionals: list[str] = []
    position = 0
    while position < len(rest):
        arg = rest[position]
        position += 1
        if arg == "--":
            positionals.extend(rest[position:])
            break
        if arg in ARG_VALUE_FLAGS:
            position += 1
            continue
        if arg.startswith("--"):
            name = arg.split("=", 1)[0]
            flags_seen.add(name)
            if name == "--no-verify":
                return True
            if sub == "push" and (name in FORCE_FLAGS or name in ("--mirror", "--all")):
                return True
            continue
        if arg.startswith("-") and len(arg) > 1:
            flags, takes_value = _short_flags(arg)
            flags_seen.update(f"-{flag}" for flag in flags)
            if sub == "commit" and "n" in flags:
                return True
            if sub == "push" and "f" in flags:
                return True
            if takes_value:
                position += 1
            continue
        positionals.append(arg)
    if sub == "push":
        # 先頭の語は remote。残りが refspec で、force か main の削除なら拒否する。
        deletes = bool({"--delete", "-d"} & flags_seen)
        return any(
            ref.startswith("+") or ((deletes or ref.startswith(":")) and _push_destination(ref) in PROTECTED_BRANCHES)
            for ref in positionals[1:]
        )
    if sub == "add":
        bulk = {"-A", "--all"} & flags_seen
        return any(path in BULK_PATHSPECS for path in positionals) or (bool(bulk) and not positionals)
    return False


def _bypass_env(name: str, value: str) -> bool:
    return name in BYPASS_ENV and value != ""


def _blocked_segment(words: list[str], depth: int) -> bool:
    index = command_start(words, _bypass_env)
    if index < 0:
        return True
    if index >= len(words):
        return False
    head, args = os.path.basename(words[index]), words[index + 1 :]
    if head == "export":
        return any(_bypass_env(*arg.partition("=")[::2]) for arg in args if "=" in arg)
    if head == "git":
        return _git_blocked(args)
    if head == "pre-commit":
        return args[:1] == ["uninstall"]
    if depth >= MAX_DEPTH:
        return False
    if head in SHELLS:
        for position, arg in enumerate(args[:-1]):
            if SHELL_C.match(arg):
                return _blocked(args[position + 1], depth + 1)
    elif head == "eval" and args:
        return _blocked(" ".join(args), depth + 1)
    return False


COARSE = re.compile(
    r"\b(SKIP|PRE_COMMIT_ALLOW_NO_CONFIG|GIT_CONFIG_(PARAMETERS|COUNT))=\S"
    r"|\bgit\b[^;&|\n]*(--no-verify|reset\s+--hard|core\.hookspath|add\s+(-\w*A|--all|\.(\s|\x22|\x27|$))"
    r"|push\b[^;&|\n]*(\s--force|\s--mirror|\s--all|\s-\w*f|\s\+|\s:main(\s|$)))",
    re.IGNORECASE,
)


def _blocked(command: str, depth: int) -> bool:
    for line in strip_heredocs(command).split("\n"):
        try:
            parts = segments(line)
        except ValueError:
            # 字句解析できないときは安全側に、パターンが現れれば拒否する。
            if COARSE.search(line):
                return True
            continue
        if any(_blocked_segment(words, depth) for words in parts):
            return True
    return False


def blocked(command: str) -> bool:
    return _blocked(command, 0)
