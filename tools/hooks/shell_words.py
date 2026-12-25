"""PreToolUse hook の guard が共有する、シェルコマンドの字句解析。

コマンド文字列を `;` `&` `|` `(` `)` で区間に分け、区間ごとに語へ割る（引用は外す）。
引用の中の文字列は語の一部になるだけで、コマンドとしては読まない。
wrapper（`env`、`sudo`、`timeout` など）と環境変数の代入は読み飛ばし、先頭のコマンド名を取り出す。
語頭の引用外の `#` から行末まではコメントとして読まない。`nixpkgs#jq` のような語の途中の `#` と、引用の中の `#` は残す。
heredoc の本文は行ごとのコマンドではないため、`strip_heredocs` で落としてから読む。
"""

import os
import re
import shlex

SEPARATOR_CHARS = set(";&|()")
WRAPPERS = {"logrun", "time", "env", "command", "exec", "nohup", "sudo", "nice", "timeout", "caffeinate", "builtin"}
# パスを付けて呼ぶ wrapper。ファイル名で見分ける。
SCRIPT_WRAPPERS = {"devshell.sh"}
SHELLS = {"bash", "sh", "zsh"}
ENV_ASSIGN = re.compile(r"^\w+=")
NUMBER = re.compile(r"^\d+(\.\d+)?[smhd]?$")
SHELL_C = re.compile(r"^-[a-z]*c[a-z]*$")
# `bash -c` と `eval` の中身を読み直す深さの上限。
MAX_DEPTH = 3

# wrapper ごとの、値を別の語に取るフラグ。`command -p` のように値を取らない
# フラグまで値を消すと、後続のコマンドを見失う。
WRAPPER_VALUE_FLAGS = {
    "sudo": {"-u", "-g", "-h", "-p", "-C", "-D", "-R", "-T", "--user", "--group", "--host", "--prompt"},
    "env": {"-u", "--unset"},
    "nice": {"-n"},
}


HEREDOC = re.compile(r"<<-?\s*(['\"]?)([A-Za-z_]\w*)\1")
# 引用の中と、バックスラッシュで逃がした文字を置き換える印。
_QUOTED = "\0"


def _mask_quoted(line: str) -> str:
    """引用の中の文字（引用符を含む）と、バックスラッシュで逃がした文字を印に置き換える。長さは変えない。"""
    masked = list(line)
    quote = None
    index = 0
    while index < len(line):
        char = line[index]
        if quote == "'":
            masked[index] = _QUOTED
            quote = None if char == "'" else quote
        elif char == "\\" and index + 1 < len(line):
            masked[index] = masked[index + 1] = _QUOTED
            index += 1
        elif quote == '"':
            masked[index] = _QUOTED
            quote = None if char == '"' else quote
        elif char in "'\"":
            masked[index] = _QUOTED
            quote = char
        index += 1
    return "".join(masked)


def strip_comment(line: str) -> str:
    """語頭の引用外の `#` から行末までを落とす。"""
    masked = _mask_quoted(line)
    for match in re.finditer("#", masked):
        start = match.start()
        if start == 0 or masked[start - 1].isspace() or masked[start - 1] in SEPARATOR_CHARS:
            return line[:start]
    return line


def strip_heredocs(command: str) -> str:
    """heredoc の本文と終端行を落とす。

    本文の行はコマンドではないため、引用の有無によらずすべて落とす。
    引用なしの区切り（`<<EOF`）の本文にある `$(...)` は実行されうるが、読まない。
    開始の `<<` は引用の外とコメントの外にあるものだけを見る。
    """
    kept, delimiter = [], None
    for line in command.replace("\\\n", " ").split("\n"):
        if delimiter is not None:
            if line.strip() == delimiter:
                delimiter = None
            continue
        kept.append(line)
        code = strip_comment(line)
        start = re.search(r"(?<!<)<<(?!<)", _mask_quoted(code))
        match = start and HEREDOC.match(code, start.start())
        if match:
            delimiter = match[2]
    return "\n".join(kept)


def segments(line: str) -> list[list[str]]:
    """1 行を区間ごとの語のリストに割る。引用が閉じていなければ ValueError。"""
    lexer = shlex.shlex(strip_comment(line), posix=True, punctuation_chars=True)
    # shlex のコメントは語の途中の `#` も消すため使わず、`strip_comment` で落とす。
    lexer.commenters = ""
    lexer.whitespace_split = True
    result: list[list[str]] = [[]]
    for token in lexer:
        if set(token) <= SEPARATOR_CHARS:
            result.append([])
        else:
            result[-1].append(token)
    return result


def command_start(words: list[str], on_env=None) -> int:
    """wrapper、環境変数の代入、フラグ、数値を読み飛ばし、コマンド名の位置を返す。

    on_env は `NAME=value` の代入ごとに呼ぶ。真を返したら -1 を返して呼び出し側へ知らせる。
    """
    index = 0
    value_flags: set[str] = set()
    while index < len(words):
        word = words[index]
        if word in value_flags:
            index += 2
            continue
        # `bash tools/devshell.sh <コマンド>` は、シェル名も読み飛ばす。
        runs_wrapper = word in SHELLS and index + 1 < len(words) and os.path.basename(words[index + 1]) in SCRIPT_WRAPPERS
        if word in WRAPPERS or runs_wrapper or os.path.basename(word) in SCRIPT_WRAPPERS:
            value_flags.update(WRAPPER_VALUE_FLAGS.get(word, ()))
            index += 1
            continue
        if ENV_ASSIGN.match(word):
            if on_env is not None and on_env(*word.partition("=")[::2]):
                return -1
            index += 1
            continue
        if word.startswith("-") or NUMBER.match(word):
            index += 1
            continue
        break
    return index
