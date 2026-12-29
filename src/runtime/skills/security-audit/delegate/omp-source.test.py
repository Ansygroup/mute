import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory


class OmpSourceTest(unittest.TestCase):
    def setUp(self):
        code = Path(__file__).with_name('omp-source.py')
        scope = {'tool': lambda function: function}
        exec(compile(code.read_text(encoding='utf-8'), str(code), 'exec'), scope)
        self.read = scope['audit_source']
        temp = self.enterContext(TemporaryDirectory())
        self.base = Path(temp)
        self.root = self.base / 'approved'
        self.root.mkdir()
        scope['use_audit_roots']({'repo': self.root})
        self.addCleanup(scope['use_audit_roots'], {})

    def test_read_and_search_nested_text(self):
        (self.root / 'dir').mkdir()
        (self.root / 'dir' / 'file').write_text('first\nmarker\nlast', encoding='utf-8')
        self.assertEqual(self.read('repo', 'read', 'dir/file', 2, 2), '2: marker')
        self.assertEqual(self.read('repo', 'search', needle='marker'), 'dir/file:2: marker')
        self.assertEqual(self.read('repo', 'list', 'dir'), 'file')

    def test_secret_bearing_files_are_not_read_or_searched(self):
        (self.root / '.env').write_text('API_KEY=supersecretvalue\n', encoding='utf-8')
        (self.root / '.npmrc').write_text('//registry.example.com/:_authToken=tokensecretvalue\n', encoding='utf-8')
        (self.root / 'app.py').write_text('marker\n', encoding='utf-8')
        for name in ('.env', '.npmrc'):
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.read('repo', 'read', name)
        self.assertEqual(self.read('repo', 'search', needle='supersecretvalue'), '')
        self.assertEqual(self.read('repo', 'search', needle='tokensecretvalue'), '')
        self.assertEqual(self.read('repo', 'search', needle='marker'), 'app.py:1: marker')
        # The name still lists: that a secret-bearing file exists is itself a finding.
        self.assertIn('.env', self.read('repo', 'list').split('\n'))

    def test_no_other_roots_or_special_files(self):
        outside = self.base / 'private'
        outside.write_text('private marker', encoding='utf-8')
        (self.root / 'symlink').symlink_to(outside)
        (self.root / 'symlink-dir').symlink_to(self.base, target_is_directory=True)
        os.link(outside, self.root / 'hardlink')
        os.mkfifo(self.root / 'fifo')
        (self.root / '.git').write_text('private marker', encoding='utf-8')
        for name in (str(outside), '../private', 'https://example.invalid/', 'local://other',
                     'symlink', 'symlink-dir/private', 'hardlink', 'fifo', '.git'):
            with self.subTest(name=name), self.assertRaises((OSError, ValueError)):
                self.read('repo', 'read', name)
        self.assertEqual(self.read('repo', 'search', needle='private marker'), '')


if __name__ == '__main__':
    unittest.main()
