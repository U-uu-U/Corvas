"""Archive art CONFIG bindings without restarting CONFIG or relay services."""
import argparse
import json
from pathlib import Path
import runpy

ROOT = Path(__file__).resolve().parents[1]
REMOTE = '/srv/flow-config/retire-art-site.mjs'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    helper = runpy.run_path(str(ROOT / 'scripts/config-channel-control.py'))
    client = helper['connect']()

    def run(command, data=None):
        stdin, stdout, stderr = client.exec_command('sudo -n ' + command, timeout=40)
        if data is not None:
            stdin.write(data)
        stdin.channel.shutdown_write()
        output, error = stdout.read().decode(), stderr.read().decode()
        if stdout.channel.recv_exit_status():
            raise RuntimeError(error[-1200:] or 'Remote catalog operation failed')
        return output

    try:
        source = (ROOT / 'configserver/retire-art-site.mjs').read_text(encoding='utf-8')
        exists = run('test -f ' + REMOTE + ' && echo present || true').strip() == 'present'
        if exists:
            assert run('cat ' + REMOTE) == source, 'Existing remote operation differs; review before replacing it'
        else:
            run('sh -c \'umask 022; cat > ' + REMOTE + '\'', source.encode('utf-8'))
        before_pid = run('systemctl show flow-config -p MainPID --value').strip()
        before_containers = run('docker ps --format "{{.Names}} {{.ID}}"')
        command = 'runuser -u flowconfig -- /srv/flow-config/runtime/node ' + REMOTE
        result = json.loads(run(command + (' --apply' if args.apply else '')))
        after_pid = run('systemctl show flow-config -p MainPID --value').strip()
        after_containers = run('docker ps --format "{{.Names}} {{.ID}}"')
        result['configPidUnchanged'] = before_pid == after_pid
        result['containersUnchanged'] = before_containers == after_containers
        if args.apply:
            result['canvas'] = helper['refresh_canvas']('stable', 'http://127.0.0.1:18765')
        print(json.dumps(result, ensure_ascii=False))
    finally:
        client.close()


if __name__ == '__main__':
    main()
