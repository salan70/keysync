import unittest

from tools import check_secrets as c


class CheckSecretsTest(unittest.TestCase):
    def errors(self, path, body):
        return c.check(None, [path], read=lambda root, name: body)

    def test_token_and_private_key_are_reported(self):
        # 検査が自分自身を拾わないように、値は連結して作る。
        for body in ('ghp_' + 'a' * 36, 'sk-ant-' + 'a' * 30, '-----BEGIN ' + c.PRIVATE_KEY + '-----'):
            with self.subTest(body=body[:8]):
                self.assertEqual(len(self.errors('src/a.ts', body.encode())), 1)

    def test_secret_file_names_are_reported_but_templates_pass(self):
        for name in ('.env', 'x/.env.local', 'key.pem', 'credentials.json'):
            self.assertTrue(self.errors(name, b''))
        for name in ('.env.example', '.envrc'):
            self.assertEqual(self.errors(name, b''), [])

    def test_ordinary_binary_and_deleted_files_pass(self):
        self.assertEqual(self.errors('src/a.ts', b'const key = "KC_A";'), [])
        self.assertEqual(self.errors('a.bin', b'\0ghp_' + b'a' * 36), [])
        self.assertEqual(self.errors('gone.ts', None), [])


if __name__ == '__main__':
    unittest.main()
