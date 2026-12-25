import json
import subprocess
import sys
import unittest
from pathlib import Path

from tools.pstack import spawn_guard as g

ROOT = Path(__file__).resolve().parents[2]
DELEGATE = 'mcp__t3-code__delegate_task'


class SpawnGuardTest(unittest.TestCase):
    def test_agent_needs_model_and_effort(self):
        self.assertIsNone(g.check('Agent', {'model': 'opus', 'effort': 'high'}))
        self.assertIn('model', g.check('Agent', {'effort': 'high'}))
        self.assertIn('effort', g.check('Agent', {'model': 'opus'}))
        self.assertIn('model、effort', g.check('Agent', {'model': ' ', 'effort': ''}))

    def test_spawn_agent_uses_reasoning_effort(self):
        self.assertIsNone(g.check('spawn_agent', {'model': 'sol', 'reasoning_effort': 'high'}))
        self.assertIn('effort', g.check('spawn_agent', {'model': 'sol'}))

    def test_delegate_needs_provider_model_and_effort(self):
        options = [{'id': 'effort', 'value': 'high'}]
        full = {'target': {'providerInstanceId': 'codex', 'model': 'sol', 'options': options}}
        self.assertIsNone(g.check(DELEGATE, full))
        self.assertIn('provider', g.check(DELEGATE, {'target': {'model': 'sol', 'options': options}}))
        self.assertIn('effort', g.check(DELEGATE, {'target': {'providerInstanceId': 'codex', 'model': 'sol'}}))

    def test_other_tools_and_bad_input_are_ignored(self):
        self.assertIsNone(g.check('Bash', {}))
        self.assertIn('model', g.check('Agent', None))

    def test_hook_fails_open_and_stays_silent_for_other_tools(self):
        def run(text):
            return subprocess.run([sys.executable, str(ROOT / 'tools/pstack/spawn_guard.py')],
                                  input=text, capture_output=True, text=True)
        broken = run('not json')
        self.assertEqual(broken.returncode, 0)
        self.assertIn('警告', broken.stderr)
        self.assertEqual(run(json.dumps({'tool_name': 'Bash'})).stdout, '')
        advice = run(json.dumps({'tool_name': 'Agent', 'tool_input': {}}))
        self.assertEqual(advice.returncode, 0)
        self.assertIn('未指定', json.loads(advice.stdout)['systemMessage'])


if __name__ == '__main__':
    unittest.main()
