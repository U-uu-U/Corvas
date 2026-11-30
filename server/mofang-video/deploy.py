"""Deploy scoped N/NB services; keep credentials out of source and receipts."""
import argparse
import json
import os
from pathlib import Path
import runpy
import shlex
import sys
import time
import paramiko

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
REMOTE = '/opt/corvas-mofang-video'
sys.stdout.reconfigure(encoding='utf-8')


def connect(site):
    if site == 'art':
        return runpy.run_path(str(ROOT / 'scripts/deploy-release-page.py'))['connect']('art')
    host = os.getenv('NEWAPI_SSH_HOST', '154.12.57.46')
    if host in ('154.12.57.46', '154.12.57.162') and os.getenv('ALLOW_RETIRED_HOST') != '1':
        raise RuntimeError(f'Refusing retired host {host}; set NEWAPI_SSH_HOST or ALLOW_RETIRED_HOST=1 to override')
    client = paramiko.SSHClient(); client.load_system_host_keys()
    policy = paramiko.AutoAddPolicy() if os.getenv('ALLOW_UNKNOWN_SSH_HOST_KEY') == '1' else paramiko.RejectPolicy()
    client.set_missing_host_key_policy(policy)
    client.connect(host, int(os.getenv('NEWAPI_SSH_PORT', '61979')),
        username=os.getenv('NEWAPI_SSH_USER', 'root'), password=os.environ['NEWAPI_SSH_PASSWORD'], look_for_keys=False, allow_agent=False, timeout=15)
    return client


def run(client, command, payload=None, timeout=90):
    stdin, out, err = client.exec_command(command, timeout=timeout)
    if payload is not None:
        stdin.write(payload); stdin.channel.shutdown_write()
    result, error = out.read().decode(), err.read().decode()
    if out.channel.recv_exit_status():
        raise RuntimeError(error[-1600:] or 'Remote operation failed')
    return result


def stage(client, site):
    run(client, 'mkdir -p ' + REMOTE + '/state ' + REMOTE + '/media')
    sources = {name: HERE / name for name in ['adapter.py', 'models.json', 'newapi-plugin.mjs', 'configure-art.py', 'configure-ai.py', 'publish.mjs', 'verify.py', 'compat-path.py']}
    sources['catalog-helper.py'] = ROOT / 'server/seedance-hm/add-zhubo-september.py'
    with client.open_sftp() as sftp:
        for name, source in sources.items():
            target = REMOTE + '/' + name; raw = source.read_bytes()
            try:
                with sftp.open(target, 'rb') as current:
                    assert current.read() == raw, 'Staged file differs; review before overwriting ' + name
            except FileNotFoundError:
                with sftp.open(target, 'wb') as output:
                    output.write(raw)
                sftp.chmod(target, 0o644)
    run(client, 'chown -R 1000:1000 ' + REMOTE + '/state ' + REMOTE + '/media')
    existing = run(client, "docker ps -a --filter name=^/mofang-video-adapter$ --format '{{.Names}}'").strip()
    if not existing:
        source = 'seedance968-adapter' if site == 'art' else 'seedance-direct-adapter'
        image = run(client, 'docker inspect ' + source + " --format '{{.Image}}'").strip()
        network = 'tokensbyte-network' if site == 'art' else 'new-api_new-api-network'
        media = '/opt/flow-canvas-upload/data' if site == 'art' else REMOTE + '/media'
        media_url = 'https://art.ravenhash.org/fc-media/files' if site == 'art' else 'http://mofang-video-adapter:3016/media'
        args = ['docker', 'run', '-d', '--name', 'mofang-video-adapter', '--restart', 'unless-stopped', '--network', network,
                '--user', '1000:1000', '--read-only', '--memory', '192m', '--pids-limit', '96', '--cap-drop', 'ALL',
                '--security-opt', 'no-new-privileges:true', '-e', 'PUBLIC_MEDIA=' + media_url,
                '-v', REMOTE + '/adapter.py:/app/adapter.py:ro', '-v', REMOTE + '/models.json:/app/models.json:ro',
                '-v', REMOTE + '/state:/state', '-v', media + ':/media', '-w', '/app', image, 'python', '-B', 'adapter.py']
        run(client, shlex.join(args))
    for attempt in range(5):
        try:
            health = json.loads(run(client, 'docker exec mofang-video-adapter python -c ' + shlex.quote("import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:3016/health',timeout=3).read().decode())")))
            assert health['ok'] and health['models'] == ['sd2.5-n', 'sd2.5-nb']
            return {'site': site, 'staged': True, 'healthy': True}
        except RuntimeError:
            if attempt == 4:
                raise
            time.sleep(1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('site', choices=['art', 'ai'])
    parser.add_argument('action', choices=['stage', 'configure', 'publish'])
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args(); client = connect(args.site)
    try:
        if args.action == 'stage':
            result = stage(client, args.site)
        elif args.action == 'publish':
            assert args.site == 'ai'
            result = json.loads(run(client, 'runuser -u flowconfig -- /srv/flow-config/runtime/node ' + REMOTE + '/publish.mjs' + (' --apply' if args.apply else '')))
        else:
            body = None
            if args.site == 'ai':
                art = connect('art')
                try:
                    key = json.loads(run(art, 'docker exec tokensbyte-postgres psql -X -qAt -U tokensapi -d tokensapi -c ' + shlex.quote('SELECT to_json(api_key) FROM channels WHERE id=4;')))
                finally:
                    art.close()
                body = json.dumps({'apiKey': key}).encode()
            result = json.loads(run(client, 'python3 -B ' + REMOTE + '/configure-' + args.site + '.py' + (' --apply' if args.apply else ''), body))
        print(json.dumps(result, ensure_ascii=False))
    finally:
        client.close()


if __name__ == '__main__':
    main()
