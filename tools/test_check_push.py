"""tools/check-push.sh を、一時リポジトリの履歴で確かめる。"""

import os
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / "check-push.sh"


class CheckPushTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        # pre-push の中で走っても、外側のリポジトリを指す変数を引き継がない。
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(("GIT_", "PRE_COMMIT_"))}
        self.root = temp.name
        self.git("init", "-q")
        self.base = self.commit("base")
        self.pushed = self.commit("pushed")
        self.ahead = self.commit("ahead")
        self.git("checkout", "-q", self.base)
        self.rewritten = self.commit("rewritten")

    def git(self, *args):
        return subprocess.run(
            ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", *args],
            cwd=self.root, env=self.env, check=True, capture_output=True, text=True,
        ).stdout.strip()

    def commit(self, message):
        self.git("commit", "-q", "--allow-empty", "-m", message)
        return self.git("rev-parse", "HEAD")

    def push(self, branch, to):
        env = {**self.env, "PRE_COMMIT_REMOTE_BRANCH": branch,
               "PRE_COMMIT_FROM_REF": self.pushed, "PRE_COMMIT_TO_REF": to}
        return subprocess.run([str(SCRIPT)], cwd=self.root, env=env, capture_output=True, text=True).returncode

    def test_push_that_drops_commits_from_main_is_rejected(self):
        self.assertEqual(self.push("refs/heads/main", self.rewritten), 1)

    def test_ordinary_push_and_other_branches_pass(self):
        self.assertEqual(self.push("refs/heads/main", self.ahead), 0)
        self.assertEqual(self.push("refs/heads/topic", self.rewritten), 0)


if __name__ == "__main__":
    unittest.main()
