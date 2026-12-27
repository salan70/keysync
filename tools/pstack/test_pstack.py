import hashlib
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path, PurePosixPath
from unittest.mock import patch

from tools.pstack import local_models, pstack

LICENSE = b'MIT license fixture'
SKILL = b'---\nname: how\n---\nupstream body\n'
MODE = b'---\nname: poteto-mode\n---\nmode body\n'


def sha(body):
    return hashlib.sha256(body).hexdigest()


class InstallTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.repo = Path(directory.name)
        self.upstream = {'pstack/LICENSE': LICENSE, 'pstack/skills/how/SKILL.md': SKILL,
                         'pstack/skills/poteto-mode/SKILL.md': MODE}
        (self.repo / 'overlays').mkdir()
        (self.repo / 'overlays/poteto-mode.md').write_text('## Project overrides\nlocal rule\n')
        self.data = {
            'pin': 'a' * 40,
            'install': {'pstack/LICENSE': 'upstream/LICENSE',
                        'pstack/skills/how/': 'skills/how/',
                        'pstack/skills/poteto-mode/': 'skills/poteto-mode/'},
            'exclude': ['pstack/skills/poteto-mode/scripts/'],
            'overlays': {'pstack/skills/poteto-mode/SKILL.md': 'overlays/poteto-mode.md'},
            'files': {name: sha(body) for name, body in self.upstream.items()},
        }
        self.write_manifest()
        for target, value in (('ROOT', self.repo), ('REPO', self.repo)):
            patcher = patch.object(pstack, target, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        fetch = patch.object(pstack, 'fetch', side_effect=lambda pin, name: self.upstream[name])
        self.fetch = fetch.start()
        self.addCleanup(fetch.stop)

    def write_manifest(self):
        (self.repo / 'manifest.json').write_text(json.dumps(self.data))

    def test_sync_installs_files_and_appends_overlay(self):
        self.assertFalse(pstack.status()['valid'])
        result = pstack.sync()
        self.assertTrue(result['valid'], result)
        self.assertEqual((self.repo / 'skills/how/SKILL.md').read_bytes(), SKILL)
        mode = (self.repo / 'skills/poteto-mode/SKILL.md').read_text()
        self.assertTrue(mode.startswith(MODE.decode()))
        self.assertIn('pstack project overlay: overlays/poteto-mode.md', mode)
        self.assertTrue(mode.endswith('local rule\n'))

    def test_sync_skips_verified_files(self):
        pstack.sync()
        self.fetch.reset_mock()
        pstack.sync()
        self.fetch.assert_not_called()

    def test_edit_to_upstream_part_is_detected_and_repaired(self):
        pstack.sync()
        target = self.repo / 'skills/poteto-mode/SKILL.md'
        target.write_text(target.read_text().replace('mode body', 'edited body'))
        self.assertEqual(pstack.status()['invalid'], ['pstack/skills/poteto-mode/SKILL.md'])
        self.assertTrue(pstack.sync()['valid'])

    def test_overlay_change_requires_sync(self):
        pstack.sync()
        (self.repo / 'overlays/poteto-mode.md').write_text('## Project overrides\nnew rule\n')
        self.assertFalse(pstack.status()['valid'])
        pstack.sync()
        self.assertIn('new rule', (self.repo / 'skills/poteto-mode/SKILL.md').read_text())

    def test_agent_model_is_replaced_and_verified(self):
        name = 'pstack/skills/how/SKILL.md'
        self.upstream[name] = b'---\nname: how\nmodel: cursor-slug\n---\nbody\n'
        self.data['files'][name] = sha(self.upstream[name])
        self.data['agent_models'] = {name: {'upstream': 'cursor-slug', 'installed': 'inherit'}}
        self.write_manifest()
        self.assertTrue(pstack.sync()['valid'])
        target = self.repo / 'skills/how/SKILL.md'
        self.assertIn('\nmodel: inherit\n', target.read_text())
        target.write_bytes(self.upstream[name])
        self.assertEqual(pstack.status()['invalid'], [name])

    def test_invalid_agent_model_is_rejected(self):
        model = {'upstream': 'cursor-slug', 'installed': 'inherit'}
        for models in ([], {'pstack/skills/how/TYPO.md': model},
                       {'pstack/skills/how/SKILL.md': {'upstream': 'cursor-slug'}},
                       {'pstack/skills/how/SKILL.md': 'inherit'}):
            with self.subTest(models=models):
                self.data['agent_models'] = models
                self.write_manifest()
                with self.assertRaises(ValueError):
                    pstack.manifest()

    def test_changed_upstream_agent_model_stops_sync(self):
        self.data['agent_models'] = {
            'pstack/skills/how/SKILL.md': {'upstream': 'cursor-slug', 'installed': 'inherit'}}
        self.write_manifest()
        with self.assertRaisesRegex(ValueError, 'Agent model changed upstream'):
            pstack.sync()

    def test_stale_file_in_managed_directory_is_removed(self):
        pstack.sync()
        stale = self.repo / 'skills/how/old.md'
        stale.write_text('removed upstream')
        self.assertEqual(pstack.status()['stale'], ['skills/how/old.md'])
        self.assertTrue(pstack.sync()['valid'])
        self.assertFalse(stale.exists())

    def test_checksum_mismatch_writes_nothing(self):
        self.upstream['pstack/skills/how/SKILL.md'] = b'tampered'
        with self.assertRaises(ValueError):
            pstack.sync()
        self.assertFalse((self.repo / 'skills/how/SKILL.md').exists())
        self.assertFalse((self.repo / 'upstream/LICENSE').exists())

    def test_excluded_and_unmapped_paths_are_rejected(self):
        for name in ('pstack/skills/poteto-mode/scripts/run.ts', 'pstack/skills/ketchup/SKILL.md'):
            self.data['files'][name] = 'b' * 64
            self.write_manifest()
            with self.assertRaises(ValueError):
                pstack.manifest()
            del self.data['files'][name]

    def test_unsafe_paths_and_links_are_rejected(self):
        self.data['install']['pstack/skills/why/'] = '../outside/'
        self.data['files']['pstack/skills/why/SKILL.md'] = 'b' * 64
        self.write_manifest()
        with self.assertRaises(ValueError):
            pstack.manifest()
        del self.data['install']['pstack/skills/why/'], self.data['files']['pstack/skills/why/SKILL.md']
        self.write_manifest()
        (self.repo / 'elsewhere').mkdir()
        (self.repo / 'skills').mkdir()
        (self.repo / 'skills/how').symlink_to(self.repo / 'elsewhere')
        with self.assertRaises(ValueError):
            pstack.manifest()

    def test_license_is_required(self):
        del self.data['install']['pstack/LICENSE']
        self.write_manifest()
        with self.assertRaises(ValueError):
            pstack.manifest()

    def test_propose_update_lists_changes_without_touching_manifest(self):
        before = (self.repo / 'manifest.json').read_text()
        self.upstream['pstack/skills/how/SKILL.md'] = b'new upstream'
        self.upstream['pstack/skills/how/references/new.md'] = b'added'
        tree = [*self.upstream, 'pstack/skills/ketchup/SKILL.md', 'pstack/skills/poteto-mode/scripts/x.ts']
        with patch.object(pstack, 'upstream_tree', return_value=tree):
            result = pstack.propose_update('c' * 40, self.repo / 'candidate.json')
        self.assertEqual(result['added'], ['pstack/skills/how/references/new.md'])
        self.assertEqual(result['changed'], ['pstack/skills/how/SKILL.md'])
        self.assertEqual(result['removed'], [])
        candidate = json.loads((self.repo / 'candidate.json').read_text())
        self.assertEqual(candidate['pin'], 'c' * 40)
        self.assertEqual(candidate['overlays'], self.data['overlays'])
        self.assertEqual((self.repo / 'manifest.json').read_text(), before)
        with self.assertRaises(ValueError):
            pstack.propose_update('main', self.repo / 'other.json')


class LocalModelsTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.target = self.root / local_models.NAME

    def test_worktrees_share_the_file_in_the_git_common_directory(self):
        # git の hook から動くと GIT_DIR などが入り、手元のリポジトリを書き換えてしまうので外す。
        env = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
        env.update(GIT_AUTHOR_NAME='t', GIT_AUTHOR_EMAIL='t@t', GIT_COMMITTER_NAME='t', GIT_COMMITTER_EMAIL='t@t',
                   GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM='1')
        patcher = patch.dict(os.environ, env, clear=True)
        patcher.start()
        self.addCleanup(patcher.stop)
        main = self.root / 'main'
        subprocess.run(['git', 'init', '-q', str(main)], check=True)
        subprocess.run(['git', '-C', str(main), 'commit', '-q', '--allow-empty', '-m', 'init'], check=True)
        other = self.root / 'other'
        subprocess.run(['git', '-C', str(main), 'worktree', 'add', '-q', str(other)], check=True)
        local_models.set_value(other, 'provider', 'codex')
        self.assertEqual(local_models.common_file(main), local_models.common_file(other))
        machine = self.root / 'machine' / local_models.GLOBAL_NAME
        self.assertIn('\nprovider: codex\n', local_models.show(main, machine_target=machine))

    def test_show_creates_the_template_and_keeps_existing_lines(self):
        machine = self.root / 'machine' / local_models.GLOBAL_NAME
        shown = local_models.show(self.root, self.target, machine)
        self.assertTrue(self.target.exists())
        self.assertFalse([l for l in self.target.read_text().splitlines() if l and not l.startswith('#')])
        self.assertFalse([l for l in shown.splitlines() if l and not l.startswith('#')])
        self.target.write_text('provider: claude\n')
        self.assertTrue(local_models.show(self.root, self.target, machine).endswith('\nprovider: claude\n'))

    def test_show_puts_machine_global_before_local_and_does_not_create_it(self):
        machine = self.root / 'machine' / local_models.GLOBAL_NAME
        shown = local_models.show(self.root, self.target, machine)
        self.assertFalse(machine.exists())
        self.assertNotIn('マシン共通上書き', shown)
        machine.parent.mkdir()
        machine.write_text('codex: high=sol (low-xhigh, *high)\n')
        self.target.write_text('codex: low=luna (low-max, *xhigh)\n')
        shown = local_models.show(self.root, self.target, machine)
        self.assertLess(shown.index('high=sol'), shown.index('low=luna'))
        self.assertLess(shown.index('マシン共通上書き'), shown.index('ローカル上書き'))

    def test_show_separates_headings_when_machine_file_lacks_trailing_newline(self):
        machine = self.root / 'machine' / local_models.GLOBAL_NAME
        machine.parent.mkdir()
        machine.write_text('provider: codex')
        shown = local_models.show(self.root, self.target, machine)
        self.assertIn('provider: codex\n' + local_models.HEADER.format(path=self.target)[:6], shown)
        self.assertNotIn('provider: codex#', shown)

    def test_set_global_creates_comments_only_template(self):
        machine = self.root / 'machine' / local_models.GLOBAL_NAME
        result = local_models.set_global_value('codex', 'mid=terra (low-high, *medium)', machine)
        text = machine.read_text()
        self.assertEqual(result['line'], 'codex: mid=terra (low-high, *medium)')
        self.assertIn('codex: mid=terra (low-high, *medium)\n', text)
        self.assertNotIn('provider: thread', text)
        self.assertTrue(all(line.startswith('#') or not line for line in text.splitlines()[:4]))

    def test_set_replaces_or_appends_one_line(self):
        local_models.set_value(self.root, 'ui', 'claude:opus  low', self.target)
        local_models.set_value(self.root, 'small edits', 'codex:terra medium', self.target)
        lines = self.target.read_text().splitlines()
        self.assertEqual([l for l in lines if l.startswith('ui:')], ['ui: claude:opus low'])
        self.assertEqual(lines[-1], 'small edits: codex:terra medium')
        self.assertTrue(lines[0].startswith('#'))


    def test_set_rejects_empty_or_odd_names(self):
        for key, value in (('', 'x'), ('ui', ' '), ('UI:', 'x')):
            with self.assertRaises(ValueError):
                local_models.set_value(self.root, key, value, self.target)


class OwnershipTest(unittest.TestCase):
    """sync は取り込み先のディレクトリにある manifest 外のファイルを消す。

    dotfiles（infra/ai/sync-ai-assets.sh）と Kokoronome も .claude/skills/ へ Skill を置くので、
    pstack の取り込み先は Skill ごとのディレクトリと agent ごとのファイルに限り、ほかの管理元の名前と重ねない。
    """

    # AGENTS.md の「スキル」の表。dotfiles の 3 本、Kokoronome、プロジェクト固有の Skill。
    OTHERS = {'git-operations', 'collaborating-on-github', 'verifying-environment', 'kokoronome', 'grilling'}

    def test_targets_do_not_reach_other_owners(self):
        for target in pstack.manifest()['install'].values():
            parts = PurePosixPath(target).parts
            with self.subTest(target=target):
                if parts[:2] == ('.claude', 'skills'):
                    self.assertTrue(target.endswith('/') and len(parts) == 3)
                    self.assertNotIn(parts[2], self.OTHERS)
                elif parts[0] in ('.claude', '.agents'):
                    self.assertFalse(target.endswith('/'))
                else:
                    self.assertEqual(parts[:3], ('tools', 'pstack', 'upstream'))


if __name__ == '__main__':
    unittest.main()
