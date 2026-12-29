import json
import re
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "hooks"))

import device_guard  # noqa: E402
import git_guard  # noqa: E402

ENTRY = ROOT / "tools" / "hooks" / "bash_guard.py"


def run_entry(command, *flags):
    return subprocess.run(
        [sys.executable, str(ENTRY), *flags],
        input=json.dumps({"tool_name": "Bash", "tool_input": {"command": command}}),
        text=True, capture_output=True,
    )


class GitGuardTest(unittest.TestCase):
    def test_hook_bypass_is_blocked(self):
        for command in (
            "git commit --no-verify -m x",
            "git commit -n -m x",
            "git commit -nm x",
            "git push --no-verify",
            "git -C /x commit --no-verify -m x",
            "SKIP=typecheck git commit -m x",
            "export SKIP=oxlint",
            "env SKIP=oxlint git push",
            "PRE_COMMIT_ALLOW_NO_CONFIG=1 git commit -m x",
            "git -c core.hooksPath=/dev/null commit -m x",
            "git config core.hooksPath /dev/null",
            "git config --unset core.hooksPath",
            "GIT_CONFIG_COUNT=1 git commit -m x",
            "pre-commit uninstall",
            "nix develop -c true && git commit --no-verify",
            "tools/devshell.sh git commit --no-verify -m x",
            'bash -c "git commit --no-verify -m x"',
            "git commit --no-verify -F - <<'E'\nmsg\nE",
            'git commit --no-verify -m "x',
            "echo ok # <<X\ngit commit --no-verify\nX",
        ):
            with self.subTest(command=command):
                self.assertTrue(git_guard.blocked(command))

    def test_history_rewrites_and_bulk_add_are_blocked(self):
        for command in (
            "git push --force",
            "git push -f origin main",
            "git push -uf origin x",
            "git push --force-with-lease origin main",
            "git push origin +main",
            "git push --mirror",
            "git push --all origin",
            "git push origin :main",
            "git push --delete origin main",
            "git push -d origin main",
            "git reset --hard",
            "cd x && git reset --hard origin/main",
            "git add .",
            "git add -A",
            "git add -- .",
        ):
            with self.subTest(command=command):
                self.assertTrue(git_guard.blocked(command))

    def test_ordinary_commands_pass(self):
        for command in (
            "git commit -m 'x' && git push origin main",
            "git push origin HEAD:main",
            "git push -u origin main",
            "git push origin feature/x:refs/heads/main",
            "git push --delete origin feature/x",
            "git push origin :feature/x",
            "git push --dry-run",
            "git push -n origin x",
            "git reset --soft HEAD~1",
            "git add a.txt b/c.ts",
            "git add -A docs",
            "git config --get core.hooksPath",
            "git commit -F - <<'E'\nSKIP=x git push --force\nE",
            'git commit -m "docs: --no-verify を禁止"',
            "rg 'git reset --hard' docs",
            "pre-commit run --all-files",
            "echo SKIP=x",
        ):
            with self.subTest(command=command):
                self.assertFalse(git_guard.blocked(command))


class DeviceGuardTest(unittest.TestCase):
    def test_device_and_os_writes_need_approval(self):
        for command in (
            "just mac apply",
            "just mac apply --confirm abc",
            "just mac --layout=ansi apply",
            "just linux apply",
            "just keysync mac apply",
            "just keysync cornix apply --confirm abc",
            "pnpm run keysync -- cornix apply",
            "just keysync use trial",
            "pnpm run keysync -- mac apply",
            "pnpm exec tsx src/cli/main.ts linux apply",
            "node src/cli/main.ts mac service restart",
            "just mac service install",
            "sudo just mac service restart",
            "nix develop -c just mac apply",
            "nix develop -c bash -c 'just mac apply'",
            "tools/devshell.sh just linux apply",
            "cd /x && just mac apply",
            "if true; then just mac apply; fi",
            "nix run .#install",
            "nix run github:salan70/keysync#install",
            "bash tools/install.sh",
            "./tools/install.sh",
            "sudo launchctl kickstart -k system/dev.keysync.kanata",
            'git commit -m "a\n\nb"\njust mac apply',
        ):
            with self.subTest(command=command):
                self.assertTrue(device_guard.blocked(command))

    def test_reads_and_mentions_pass(self):
        for command in (
            "just mac diff",
            "just keysync cornix diff",
            "just mac service",
            "just mac service status",
            "just mac devices",
            "just linux generate",
            "just --show mac",
            "just verify",
            "pnpm install",
            "sudo launchctl print system/dev.keysync.kanata",
            "nix develop -c just test",
            "cat tools/install.sh",
            "shellcheck tools/install.sh",
            "rg 'just mac apply' docs",
            'git commit -m "docs: just mac apply の説明"',
            "git commit -F - <<'E'\njust mac apply\nE",
        ):
            with self.subTest(command=command):
                self.assertFalse(device_guard.blocked(command))


class EntryTest(unittest.TestCase):
    def test_denied_commands_exit_2(self):
        for command, word in (("git push --force", "force"), ("nix develop path:.", "nix develop -c")):
            with self.subTest(command=command):
                result = run_entry(command)
                self.assertEqual(result.returncode, 2)
                self.assertIn(word, result.stderr)

    def test_device_command_asks_or_is_denied(self):
        asked = run_entry("just mac apply")
        self.assertEqual(asked.returncode, 0)
        self.assertEqual(json.loads(asked.stdout)["hookSpecificOutput"]["permissionDecision"], "ask")
        denied = run_entry("just mac apply", "--deny")
        self.assertEqual((denied.returncode, denied.stdout), (2, ""))
        self.assertIn("実機操作の安全性", denied.stderr)

    def test_ordinary_command_and_broken_input_are_silent(self):
        result = run_entry("git push origin main")
        self.assertEqual((result.returncode, result.stdout, result.stderr), (0, "", ""))
        broken = subprocess.run([sys.executable, str(ENTRY)], input="not json", text=True, capture_output=True)
        self.assertEqual(broken.returncode, 0)


class WiringTest(unittest.TestCase):
    """設定ファイルに書いた command を、そのまま実行して確かめる。"""

    def run_hooks(self, path, tool, tool_input):
        payload = json.dumps({"tool_name": tool, "tool_input": tool_input})
        groups = json.loads((ROOT / path).read_text())["hooks"]["PreToolUse"]
        return [
            subprocess.run(hook["command"], shell=True, input=payload, text=True, capture_output=True,
                           cwd=ROOT / "tools", env={"PATH": "/usr/bin:/bin:" + str(Path(sys.executable).parent),
                                                    "CLAUDE_PROJECT_DIR": str(ROOT)})
            for group in groups if re.search(group["matcher"], tool)
            for hook in group["hooks"]
        ]

    def test_both_hosts_stop_a_force_push(self):
        for path in (".claude/settings.json", ".codex/hooks.json"):
            with self.subTest(path=path):
                result, = self.run_hooks(path, "Bash", {"command": "git push --force"})
                self.assertEqual(result.returncode, 2, result.stderr)

    def test_device_command_per_host(self):
        claude, = self.run_hooks(".claude/settings.json", "Bash", {"command": "just mac apply"})
        self.assertIn('"ask"', claude.stdout)
        codex, = self.run_hooks(".codex/hooks.json", "Bash", {"command": "just mac apply"})
        self.assertEqual(codex.returncode, 2)

    def test_spawn_without_model_gets_advice(self):
        for path, tools in (
            (".claude/settings.json", ("Agent", "mcp__t3-code__delegate_task", "mcp__t3_code_direct__delegate_task")),
            (".codex/hooks.json", ("spawn_agent", "mcp__t3-code__delegate_task", "mcp__t3_code_direct__delegate_task")),
        ):
            for tool in tools:
                with self.subTest(path=path, tool=tool):
                    result, = self.run_hooks(path, tool, {})
                    self.assertEqual(result.returncode, 0)
                    self.assertIn("未指定", json.loads(result.stdout)["systemMessage"])


if __name__ == "__main__":
    unittest.main()
