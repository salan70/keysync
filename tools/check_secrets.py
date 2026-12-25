"""staged ファイルに秘密値らしき名前と内容が無いことを検査する。pre-commit から呼ぶ。

このリポジトリは公開しているので、混入は commit の前に止める。
内容は秘密鍵とトークンの既知のパターンだけを検査し、バイナリと画像は読み飛ばす。
引数がなければ staged の一覧を git から取る。
"""
import argparse
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
# 画像・フォント・書庫・動画は走査しない（読み飛ばす）。
SKIP_EXTENSIONS = frozenset({
    '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.icns', '.pdf',
    '.zip', '.gz', '.jar', '.ttf', '.otf', '.woff', '.woff2',
    '.mp3', '.mp4', '.mov', '.so', '.dylib', '.a', '.o',
})
PRIVATE_KEY = 'PRIVATE KEY'  # リテラルに書くと自身の検査に引っかかるため分割している
SECRET_PATTERNS = [
    ('秘密鍵', re.compile('-----BEGIN [A-Z0-9 ]*' + PRIVATE_KEY + '-----')),
    ('Anthropic の API キー', re.compile(r'sk-ant-[A-Za-z0-9_-]{20,}')),
    ('npm のトークン', re.compile(r'npm_[A-Za-z0-9]{36}')),
    ('Slack の Webhook', re.compile(r'https://hooks\.slack\.com/')),
    ('Discord の Webhook', re.compile(r'https://(?:(?:canary|ptb)\.)?discord(?:app)?\.com/api/(?:v\d+/)?webhooks/\d+/[\w-]+')),
    ('Slack のトークン', re.compile(r'xox[baprs]-[0-9A-Za-z-]+')),
    ('AWS のアクセスキー', re.compile(r'AKIA[0-9A-Z]{16}')),
    ('Google API キー', re.compile(r'AIza[0-9A-Za-z_-]{35}')),
    ('GitHub のトークン', re.compile(r'gh[pousr]_[A-Za-z0-9]{36}')),
    ('GitHub の fine-grained PAT', re.compile(r'github_pat_[A-Za-z0-9_]{82}')),
]


def filename_error(path):
    """秘密値を置く慣例のある名前なら説明文を返す。雛形（.env.example など）と direnv の設定は除く。"""
    name = Path(path).name
    if name in ('.env.example', '.env.sample', '.envrc'):
        return None
    if (name == '.env' or name.startswith('.env.') or name == 'credentials.json'
            or (name.startswith('service-account') and name.endswith('.json'))
            or name.endswith(('.pem', '.key', '.keystore', '.jks', '.p8',
                              '.p12', '.mobileprovision'))
            or name.startswith('id_rsa')):
        return f'{path}: 秘密値を置く名前のファイルです'
    return None


def content_errors(path, text):
    """本文に秘密値らしき値があれば説明文の一覧を返す。"""
    return [f'{path}: {kind}らしき値があります'
            for kind, pattern in SECRET_PATTERNS if pattern.search(text)]


def staged_content(root, path):
    """index に staged された内容をバイト列で返す。取れなければ（削除など）None。"""
    try:
        return subprocess.check_output(['git', 'show', ':' + path],
                                       cwd=root, stderr=subprocess.DEVNULL)
    except (subprocess.CalledProcessError, OSError):
        return None


def staged_paths(root):
    try:
        out = subprocess.check_output(
            ['git', 'diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR'],
            cwd=root, stderr=subprocess.DEVNULL)
    except (subprocess.CalledProcessError, OSError):
        return None
    return [path for path in out.decode().split('\0') if path]


def check(root, paths, read=staged_content):
    """paths の各ファイルを検査し、違反の説明文の一覧を返す。"""
    errors = []
    for path in paths:
        error = filename_error(path)
        if error:
            errors.append(error)
            continue
        if Path(path).suffix.lower() in SKIP_EXTENSIONS:
            continue
        data = read(root, path)
        if data is None or b'\0' in data:
            continue
        try:
            text = data.decode('utf-8')
        except UnicodeDecodeError:
            continue
        errors.extend(content_errors(path, text))
    return errors


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('files', nargs='*', help='検査する staged ファイル（省略時は git から取る）')
    args = parser.parse_args(argv)
    paths = args.files if args.files else staged_paths(ROOT)
    if paths is None:
        print('staged ファイルの一覧を取得できませんでした', file=sys.stderr)
        return 2
    errors = check(ROOT, paths)
    for error in errors:
        print(error, file=sys.stderr)
    return 1 if errors else 0


if __name__ == '__main__':
    sys.exit(main())
