"""Read-only public-package check. Never print matched contents or unknown paths."""
import argparse
import re
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
FILES = (HERE / 'public-files.txt').read_text(encoding='utf-8').splitlines()
EXPLICIT_FILES = {
    '.agents/skills/convert-tasks-to-linear/SKILL.md',
    '.agents/skills/convert-tasks-to-linear/scripts/convert_tasks_to_linear.py',
    '.agents/skills/convert-tasks-to-linear/tests/test_action_scope.py',
    '.agents/skills/convert-tasks-to-linear/tests/test_publication.py',
    '.agents/skills/linear/queries/project_planning_state.graphql',
    '.agents/skills/linear/queries/project_task_graph_dependencies.graphql',
    '.github/scripts/review_gate.py',
    '.github/scripts/test_review_gate.py',
}
PATTERNS = {
    'personal home': r'/(Users|home)/(?!node\b)[\w.-]+|[a-z]:\\Users\\',
    'personal cache': r'[/\\]\.npm[/\\]_npx[/\\][a-f0-9]{8,}',
    'private link': r'linear\.app/[^/\s]+/(?:issue|project)/|(?:app\.)?notion\.(?:so|com)/p/',
    'credential': r'-----BEGIN [\w ]*PRIVATE KEY|(?:lin_api_|gh[pousr]_|github_pat_|sk-proj-)[\w-]{12,}|https?://[^\s/@]+:[^\s/@]+@',
    'key assignment': r'''^\s*(?:export\s+)?["']?(?:LINEAR_API_KEY|OPENAI_API_KEY|GH_TOKEN|GITHUB_TOKEN)["']?\s*[:=]\s*['"]?[a-z0-9_-]+''',
    'private binding': r'''["']?slugId["']?\s*:\s*["'](?!example-trial["'])[a-z0-9-]+["']''',
}


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def screen(name, data, public_lines=()):
    if name not in FILES:
        return 'path outside manifest'
    if b'\x00' in data:
        return 'binary file'
    # Existing public tests include example home paths. Review only new content.
    for number, line in enumerate(data.splitlines(), 1):
        if line in public_lines:
            continue
        text = line.decode('utf-8')
        for reason, pattern in PATTERNS.items():
            if re.search(pattern, text, re.I):
                return f'{name} line {number} ({reason})'
    return None


def self_test():
    sample = b'public test input\n'
    if screen('trial/mac', sample):
        raise SystemExit('Clean control failed')
    for name in ('.env', 'var/trial/project.json', 'trial/receipt.png', '../private.txt'):
        if not screen(name, sample):
            raise SystemExit('An excluded file passed the path check')
    try:
        inspect('index', ['var/trial/private-canary.txt'], {})
    except SystemExit as error:
        if 'outside the public manifest' not in str(error):
            raise
    else:
        raise SystemExit('A private staged path passed the index check')
    for data in (b'LINEAR_API_KEY=' + b'private-canary', b'/Users' + b'/sample/work',
                 b'{"slugId":' + b'"private-sample"}', b'\0'):
        if not screen('trial/mac', data):
            raise SystemExit('A private sample passed the content check')
    print('Clean control passed. Four excluded paths, a staged path and four private samples rejected.')


def read_candidate(path, version):
    if version == 'working tree':
        file = ROOT / path
        if file.resolve() != file or not file.is_file():
            raise SystemExit(f'Expected an ordinary file at {path}')
        return file.read_bytes()
    staged = version == 'index'
    entry = git('ls-files', '--stage', '--', path) if staged else git('ls-tree', version, '--', path)
    if entry.count(b'\n') != 1 or not entry.startswith((b'100644 ', b'100755 ')):
        raise SystemExit(f'Unexpected file mode or missing file at {version} {path}')
    return git('cat-file', 'blob', ('' if staged else version) + ':' + path)


def inspect(version, paths, public):
    for name in paths:
        if name not in FILES:
            raise SystemExit(f'{version} includes a path outside the public manifest. Review the file list privately.')
        reason = screen(name, read_candidate(name, version), public.get(name, ()))
        if reason:
            raise SystemExit(f'{version} blocked at {reason}')
    print(f'{version} checked {len(paths)} files.')


def changed(*args):
    return [p.decode('utf-8') for p in git('diff', '--name-only', '--no-renames', '-z', *args, '--').split(b'\0') if p]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base', default='origin/main', help='Already public base, default origin/main')
    parser.add_argument('--staged', action='store_true', help='Check staged changes instead of the full working manifest')
    parser.add_argument('--self-test', action='store_true', help='Run synthetic checks only')
    options = parser.parse_args()
    if options.self_test:
        self_test()
        return
    if not FILES or len(FILES) != len(set(FILES)) or any(
        not re.fullmatch(r'[\w./-]+', p) or '..' in p.split('/') or
        not (p in ('.gitignore', 'AGENTS.md') or p in EXPLICIT_FILES or p.startswith(('trial/', 'crates/', 'docs/')))
        for p in FILES
    ):
        raise SystemExit('Invalid or duplicate manifest path')
    base = git('rev-parse', '--verify', '--end-of-options', options.base + '^{commit}').decode().strip()
    if subprocess.run(['git', 'merge-base', '--is-ancestor', base, 'HEAD'], cwd=ROOT).returncode:
        raise SystemExit('Public base must be an ancestor of the proposed branch')
    public = {p: set(git('cat-file', 'blob', base + ':' + p).splitlines())
              for p in git('ls-tree', '-r', '--name-only', base, '--', *FILES).decode().splitlines()}
    commits = git('rev-list', '--reverse', base + '..HEAD').decode().splitlines()
    for commit in commits:
        inspect(commit, changed(commit + '^1', commit), public)
        reason = screen('trial/portable/README.md', git('log', '-1', '--format=%B', commit))
        if reason:
            raise SystemExit(f'Inspect the message of unpublished commit {commit}')
    print(f'Checked {len(commits)} unpublished commits since {base[:12]}.')
    staged = changed('--cached', 'HEAD')
    if staged:
        inspect('index', staged, public)
    elif options.staged:
        raise SystemExit('Nothing is staged')
    if not options.staged:
        inspect('working tree', FILES, public)


if __name__ == '__main__':
    main()
