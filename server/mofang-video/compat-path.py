"""Add a scoped legacy video-path alias on the ai ingress, preserving other hosts."""
import datetime as dt
import json
import os
from pathlib import Path
import subprocess
import sys

file = Path('/etc/caddy/Caddyfile')
before = file.read_text()
anchor = 'ai.ravenhash.org {'
assert before.count(anchor) == 1, 'AI vhost is ambiguous'
rule = '''
    @corvasLegacyVideo path_regexp corvasLegacyVideo ^/v1/video/generations(/[^/]+)?$
    rewrite @corvasLegacyVideo /v1/videos{re.corvasLegacyVideo.1}
'''
if '@corvasLegacyVideo' in before:
    assert rule in before, 'Existing compatibility rule differs'
    print(json.dumps({'unchanged': True})); sys.exit(0)
after = before.replace(anchor, anchor + rule, 1)
temp = file.with_name('Caddyfile.mofang-' + dt.datetime.now(dt.timezone.utc).strftime('%Y%m%d%H%M%S') + '.tmp')
with temp.open('x') as target:
    target.write(after)
try:
    subprocess.run(['caddy', 'validate', '--config', str(temp), '--adapter', 'caddyfile'], check=True, capture_output=True)
    receipt = {'validated': True, 'applied': False, 'host': 'ai.ravenhash.org'}
    if '--apply' in sys.argv:
        assert file.read_text() == before, 'Ingress changed concurrently'
        backup = Path('/var/backups') / ('Caddyfile-mofang-' + dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
        backup.write_text(before); backup.chmod(0o600)
        temp.chmod(file.stat().st_mode & 0o777)
        os.replace(temp, file)
        try:
            subprocess.run(['systemctl', 'reload', 'caddy'], check=True, capture_output=True)
        except Exception:
            if file.read_text() == after:
                file.write_text(before)
                subprocess.run(['systemctl', 'reload', 'caddy'], check=True, capture_output=True)
            raise
        receipt.update(applied=True, backup=str(backup))
    print(json.dumps(receipt))
finally:
    temp.unlink(missing_ok=True)
