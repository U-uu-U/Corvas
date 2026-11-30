import runpy
from pathlib import Path
import unittest


DEPLOY = runpy.run_path(str(Path(__file__).with_name('deploy-newapi-sites.py')))


class SftpFixture:
    def __init__(self):
        self.renamed = []
        self.removed = []

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def posix_rename(self, source, target):
        if target.endswith('/third.mjs'):
            raise OSError('injected rename failure')
        self.renamed.append((source, target))

    def remove(self, target):
        self.removed.append(target)


class ClientFixture:
    def __init__(self, sftp):
        self.sftp = sftp

    def open_sftp(self):
        return self.sftp


class DeploymentRollbackTests(unittest.TestCase):
    def test_mid_install_failure_restores_only_applied_files(self):
        sftp = SftpFixture()
        applied = []
        changes = [('first.mjs', b'first', True), ('second.mjs', b'second', False), ('third.mjs', b'third', True)]
        with self.assertRaisesRegex(OSError, 'injected rename failure'):
            DEPLOY['install_staged_files'](sftp, changes, applied)
        self.assertEqual(applied, [('first.mjs', True), ('second.mjs', False)])
        commands = []
        failures = DEPLOY['rollback_files'](ClientFixture(sftp), commands.append, applied, '/backup')
        self.assertEqual(failures, [])
        self.assertEqual(sftp.removed, ['/srv/flow-config/second.mjs'])
        self.assertEqual(commands, ['cp /backup/srv/flow-config/first.mjs /srv/flow-config/first.mjs', 'systemctl restart flow-config'])

    def test_rollback_failures_are_collected_and_remaining_files_are_still_attempted(self):
        sftp = SftpFixture()
        commands = []

        def run(command):
            commands.append(command)
            raise OSError('injected restore failure' if command.startswith('cp ') else 'injected restart failure')

        failures = DEPLOY['rollback_files'](ClientFixture(sftp), run,
                                            [('new.mjs', False), ('existing.mjs', True)], '/backup')
        self.assertEqual(sftp.removed, ['/srv/flow-config/new.mjs'])
        self.assertEqual(len(failures), 2)
        self.assertIn('existing.mjs: injected restore failure', failures[0])
        self.assertIn('Service restart: injected restart failure', failures[1])
        self.assertEqual(commands[-1], 'systemctl restart flow-config')


if __name__ == '__main__':
    unittest.main()
