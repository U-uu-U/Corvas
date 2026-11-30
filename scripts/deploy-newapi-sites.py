"""Deploy CONFIG's art/New API integration; never alter relay wallets or channels."""
import argparse
import json
from pathlib import Path
import runpy
import shlex
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
FILES = ['server.mjs', 'migrate-newapi-sites.mjs', 'schema/model-config.schema.json'] + [
    'lib/' + name for name in [
        'admin-catalog-model.mjs', 'admin-catalog-view.mjs', 'admin-editor-view.mjs',
        'admin-request-diagnostics.mjs', 'catalog-generation-health.mjs', 'catalog-sale-prices.mjs',
        'catalog-client-projection.mjs', 'newapi-integration.mjs', 'generation-health-core.cjs',
        'public-api-error.cjs', 'public-error-detail.cjs', 'customer-error-reports-client.mjs',
        'customer-error-reports.mjs', 'error-analysis.mjs', 'error-report-contract.cjs', 'pages.mjs']]

SETUP_CONNECTOR = r'''
import subprocess,json,os
from pathlib import Path
meta=json.loads(subprocess.check_output(['docker','inspect','postgres']))[0]
env=dict(item.split('=',1) for item in meta['Config']['Env'] if '=' in item)
token=subprocess.check_output(['docker','exec','postgres','psql','-X','-qAt','-U',env['POSTGRES_USER'],
    '-d',env.get('POSTGRES_DB',env['POSTGRES_USER']),'-c','select access_token from users where id=1 and role=100;'],text=True).strip()
assert len(token)>20, 'New API administrator token unavailable'
target=Path('/var/lib/flow-config/newapi-admin-credentials.json')
temporary=target.with_suffix('.tmp')
fd=os.open(temporary,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600)
with os.fdopen(fd,'w') as output: json.dump({'token':token,'userId':1},output)
import pwd
account=pwd.getpwnam('flowconfig')
os.chown(temporary,account.pw_uid,account.pw_gid)
os.replace(temporary,target)
'''


def install_staged_files(sftp, changed, applied):
    for name, _, existed in changed:
        target = '/srv/flow-config/' + name
        sftp.posix_rename(target + '.new', target)
        applied.append((name, existed))


def rollback_files(client, run, applied, backup):
    failures = []
    if not applied:
        return failures
    try:
        with client.open_sftp() as sftp:
            for name, existed in reversed(applied):
                target = '/srv/flow-config/' + name
                try:
                    if existed:
                        run('cp ' + shlex.quote(backup + target) + ' ' + shlex.quote(target))
                    else:
                        sftp.remove(target)
                except Exception as error:
                    failures.append(f'{name}: {error}')
    except Exception as error:
        failures.append(f'SFTP rollback: {error}')
    try:
        run('systemctl restart flow-config')
    except Exception as error:
        failures.append(f'Service restart: {error}')
    return failures


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    helper = runpy.run_path(str(ROOT / 'server/mofang-video/deploy.py'))
    client = helper['connect']('ai')
    run = lambda cmd, body=None: helper['run'](client, cmd, body, timeout=90)
    stamp = time.strftime('%Y%m%d-%H%M%S', time.gmtime())
    backup = '/srv/flow-config/backups/newapi-sites-' + stamp
    changed = []
    applied = []
    try:
        with client.open_sftp() as sftp:
            for name in FILES:
                local = (ROOT / 'configserver' / name).read_bytes().replace(b'\r\n', b'\n')
                target = '/srv/flow-config/' + name
                try:
                    with sftp.open(target, 'rb') as source:
                        current = source.read().replace(b'\r\n', b'\n')
                except FileNotFoundError:
                    current = None
                if current == local:
                    continue
                if current is not None:
                    base = subprocess.run(['git', 'show', 'HEAD:configserver/' + name], cwd=ROOT,
                                          capture_output=True, check=True).stdout.replace(b'\r\n', b'\n')
                    assert current == base, 'Remote change needs review: ' + name
                changed.append((name, local, current is not None))
            if not args.apply:
                print(json.dumps({'files': [name for name, _, _ in changed], 'apply': False}))
                return
            run('mkdir -p ' + shlex.quote(backup))
            for name, body, existed in changed:
                target = '/srv/flow-config/' + name
                if existed:
                    run('cp --parents ' + shlex.quote(target) + ' ' + shlex.quote(backup))
                with sftp.open(target + '.new', 'wb') as output:
                    output.write(body)
                sftp.chmod(target + '.new', 0o644)
            install_staged_files(sftp, changed, applied)
        run('python3 -', SETUP_CONNECTOR.encode())
        preview = run('runuser -u flowconfig -- /srv/flow-config/runtime/node /srv/flow-config/migrate-newapi-sites.mjs')
        run('systemctl restart flow-config')
        assert run('systemctl is-active flow-config').strip() == 'active'
        published = run('runuser -u flowconfig -- /srv/flow-config/runtime/node /srv/flow-config/migrate-newapi-sites.mjs --apply')
        print(json.dumps({'backup': backup, 'preview': json.loads(preview), 'published': json.loads(published)}, ensure_ascii=False))
    except Exception as error:
        failures = rollback_files(client, run, applied, backup)
        if failures:
            note = 'Deployment rollback incomplete: ' + '; '.join(failures)
            if hasattr(error, 'add_note'):
                error.add_note(note)
            else:
                print(note, file=sys.stderr)
        raise
    finally:
        client.close()


if __name__ == '__main__':
    main()
