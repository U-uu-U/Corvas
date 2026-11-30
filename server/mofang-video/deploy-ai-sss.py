"""Replace the three New API N tiers with SSS, keeping old services and tasks intact."""
import argparse
import hashlib
import json
from pathlib import Path
import runpy
import shlex
import time
import urllib.error
import urllib.request
import uuid

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
MODEL = 'sd2.5-sss'
OLD_MODELS = {'sd2.5-n-480p', 'sd2.5-n', 'sd2.5-nb'}
GROUP = 'Seedance 2.5 N-NB'
PLUGIN = 'ravenhash-mofang-sss'
ADAPTER = 'mofang-video-adapter-sss'
BASE = 'http://' + ADAPTER + ':3018'
DESCRIPTION = 'Seedance 2.5 SSS: 720p, 5-30s, 30 images / 10 videos / 10 audios, CNY 6.5/request'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    helper = runpy.run_path(str(ROOT / 'scripts/config-channel-control.py'))
    client = helper['connect']()
    op = runpy.run_path(str(HERE / 'deploy-ai-resolution-tiers.py'))['Deploy'](client)
    new_channel = None
    old_disabled = price_changed = group_changed = False
    try:
        op.token = op.sql('SELECT access_token FROM users WHERE id=1 AND role=100;')
        assert len(op.token) > 20
        old = op.api('GET', '/api/channel/111')
        assert old['status'] == 1 and set(old['models'].split(',')) == OLD_MODELS
        assert old['base_url'] == 'http://mofang-video-adapter-v2:3017' and old['group'] == GROUP
        assert json.loads(old['setting'])['task_plugin_key'] == 'ravenhash-mofang25'
        assert op.sql_json("SELECT count(*) FROM channels WHERE models='sd2.5-sss';") == 0, 'SSS channel already exists'
        assert op.sql_json("SELECT count(*) FROM models WHERE model_name='sd2.5-sss' AND deleted_at IS NULL;") == 0, 'SSS metadata already exists'
        price = op.api('GET', '/api/option/model_pricing?model=' + MODEL)['entries'][0]
        assert not price['configured'], 'SSS already has pricing'
        groups = json.loads(op.sql("SELECT value FROM options WHERE key='UserUsableGroups';"))
        previous_description = groups[GROUP]
        ratios = json.loads(op.sql("SELECT value FROM options WHERE key='GroupRatio';"))
        assert ratios[GROUP] == 1 and float(op.sql("SELECT value FROM options WHERE key='USDExchangeRate';")) == 1
        auto_groups = json.loads(op.sql("SELECT value FROM options WHERE key='AutoGroups';"))
        assert GROUP in auto_groups
        old_containers = op.run('sudo -n docker ps --format "{{.Names}} {{.ID}}"').splitlines()
        config_pid = op.run('sudo -n systemctl show flow-config -p MainPID --value')
        tasks = op.sql_json("SELECT count(*) FROM tasks WHERE channel_id=111 AND status NOT IN ('SUCCESS','FAILURE','CANCELED','CANCELLED','COMPLETED','DONE');")
        key = op.sql('SELECT key FROM channels WHERE id=111;')
        probe = """import sys,json,urllib.request
p=json.load(sys.stdin)
r=urllib.request.Request('https://ap.968968968.xyz/v1/models',headers={'Authorization':'Bearer '+p['key'],'User-Agent':'Corvas-Mofang/1.0'})
with urllib.request.urlopen(r,timeout=20) as response: models=json.load(response)
assert any(row.get('id')=='sd2.5-sss' for row in models['data']), 'SSS is not authorized upstream'
print('ok')
"""
        stdin, stdout, stderr = client.exec_command('sudo -n docker exec -i mofang-video-adapter-v2 python -c ' + shlex.quote(probe), timeout=35)
        stdin.write(json.dumps({'key': key})); stdin.channel.shutdown_write()
        assert stdout.read().decode().strip() == 'ok' and stdout.channel.recv_exit_status() == 0, 'Upstream probe failed'
        stderr.read()
        report = {'oldChannel': 111, 'retiredModels': sorted(OLD_MODELS), 'newModel': MODEL,
                  'saleCny': 6.5, 'group': GROUP, 'unfinishedOldTasks': tasks}
        if not args.apply:
            print(json.dumps({'applied': False, **report}))
            return

        op.backup = '/root/flow-canvas-operations/mofang-sss-' + time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())
        op.run('sudo -n install -d -m 700 ' + op.backup)
        op.private_file('before.json', json.dumps({'oldChannel': {k: old.get(k) for k in ['id','status','models','base_url','group','setting']},
            'pricing': price, 'groupDescription': previous_description, 'preflight': report}, ensure_ascii=False).encode())
        try:
            assert not op.run("sudo -n docker ps -a --filter name=^/mofang-video-adapter-sss$ --format '{{.Names}}'"), 'Review existing SSS adapter before reusing'
            folder = '/opt/corvas-mofang-video-sss'
            op.run('sudo -n install -d -m 755 ' + folder)
            for target, source in [('adapter.py', HERE / 'adapter.py'), ('models.json', HERE / 'models-sss.json')]:
                temporary = '/tmp/corvas-sss-' + uuid.uuid4().hex
                with client.open_sftp() as sftp:
                    sftp.put(str(source), temporary)
                    try: op.run('sudo -n install -o root -g root -m 644 ' + temporary + ' ' + folder + '/' + target)
                    finally: sftp.remove(temporary)
            original = json.loads(op.run('sudo -n docker inspect mofang-video-adapter-v2'))[0]
            mounts = {mount['Destination']: mount['Source'] for mount in original['Mounts']}
            assert {'/state', '/media'} <= mounts.keys()
            op.run(shlex.join(['sudo','-n','docker','run','-d','--name',ADAPTER,'--restart','unless-stopped',
                '--network','new-api_new-api-network','--user','1000:1000','--read-only','--memory','192m','--pids-limit','96',
                '--cap-drop','ALL','--security-opt','no-new-privileges:true','-e','PORT=3018','-e','PUBLIC_MEDIA='+BASE+'/media',
                '-v',folder+'/adapter.py:/app/adapter.py:ro','-v',folder+'/models.json:/app/models.json:ro',
                '-v',mounts['/state']+':/state','-v',mounts['/media']+':/media','-w','/app',original['Image'],'python','-B','adapter.py']))
            health_command = 'sudo -n docker exec ' + ADAPTER + ' python -c ' + shlex.quote(
                "import json,urllib.request;h=json.load(urllib.request.urlopen('http://127.0.0.1:3018/health',timeout=3));assert h['ok'] and h['models']==['sd2.5-sss'];print('ok')")
            for attempt in range(15):
                try:
                    assert op.run(health_command) == 'ok'
                    break
                except Exception:
                    if attempt == 14: raise
                    time.sleep(.5)
            source = (HERE / 'newapi-sss-plugin.mjs').read_text(encoding='utf-8')
            digest = hashlib.sha256(source.encode()).hexdigest()
            op.api('POST', '/api/plugin/task', {'source': source, 'sourceSha256': digest, 'enabled': True, 'remark': DESCRIPTION})
            op.api('POST', '/api/plugin/task/' + PLUGIN + '/activate', {'version': '1.0.0'})
            dry = op.api('POST', '/api/plugin/task/' + PLUGIN + '/dryrun', {'hook': 'buildSubmitRequest', 'args': [{
                'baseUrl': BASE, 'apiKey': 'fixture', 'model': MODEL, 'requestBody': {'prompt': 'fixture', 'duration': 5}}]})
            assert dry['body']['model'] == MODEL and dry['body']['duration'] == 5 and dry['body']['resolution'] == '720p'
            op.api('POST', '/api/models/', {'model_name': MODEL, 'status': 1, 'sync_official': 0, 'name_rule': 0,
                'description': (ROOT / 'docs/api/newapi-seedance25-sss.md').read_text(encoding='utf-8'),
                'endpoints': json.dumps({'openai-video': {'path': '/v1/videos', 'method': 'POST'}})})
            current_price = op.api('GET', '/api/option/model_pricing?model='+MODEL)['entries'][0]
            assert not current_price['configured'], 'SSS pricing changed during staging'
            op.api('PATCH', '/api/option/model_pricing', {'changes': [{'model_name': MODEL,
                'expected_version': current_price['version'], 'pricing': {'ModelPrice': 6.5}}]})
            price_changed = True
            current_groups = json.loads(op.sql("SELECT value FROM options WHERE key='UserUsableGroups';"))
            assert current_groups[GROUP] == previous_description, 'Group description changed concurrently'
            current_groups[GROUP] = DESCRIPTION
            op.api('PUT', '/api/option/', {'key': 'UserUsableGroups', 'value': json.dumps(current_groups, ensure_ascii=False)})
            group_changed = True
            op.api('POST', '/api/channel/', {'mode': 'single', 'channel': {'type': 61, 'name': 'Seedance 2.5 SSS',
                'status': 1, 'base_url': BASE, 'key': key, 'models': MODEL, 'group': GROUP,
                'priority': 0, 'weight': 1, 'auto_ban': 0, 'model_mapping': '{}',
                'setting': json.dumps({'task_plugin_key': PLUGIN}), 'remark': DESCRIPTION}})
            new_channel = op.sql_json("SELECT id FROM channels WHERE models='sd2.5-sss' AND base_url='" + BASE + "';")
            assert isinstance(new_channel, int)
            op.test_token_name = 'corvas-sss-check-' + uuid.uuid4().hex[:12]
            op.api('POST', '/api/token/', {'name': op.test_token_name, 'expired_time': int(time.time())+600,
                'remain_quota': 5000000, 'unlimited_quota': False, 'model_limits_enabled': False,
                'model_limits': '', 'allow_ips': '', 'group': GROUP, 'cross_group_retry': False})
            token = op.sql_json("SELECT row_to_json(t) FROM (SELECT id,key FROM tokens WHERE user_id=1 AND name='"+op.test_token_name+"' AND deleted_at IS NULL) t;")
            op.test_token_id = token['id']
            test_key = token['key'] if token['key'].startswith('sk-') else 'sk-' + token['key']
            status, body = op.http('POST', '/v1/videos', test_key, {'model': MODEL, 'prompt': 'validation only', 'duration': 4})
            assert status == 400 and '5 to 30' in json.dumps(body), 'Invalid duration was not rejected in plugin'
            request = urllib.request.Request('https://ai.ravenhash.org/v1/video/generations',
                data=json.dumps({'model': MODEL, 'prompt': 'validation only', 'duration': 4}).encode(),
                headers={'Authorization': 'Bearer '+test_key, 'Content-Type': 'application/json'})
            try:
                with urllib.request.urlopen(request, timeout=25):
                    raise AssertionError('Legacy canvas route accepted invalid duration')
            except urllib.error.HTTPError as error:
                assert error.code == 400 and '5 to 30' in error.read().decode(), 'Legacy canvas route rejected incorrectly'
            assert op.api('GET', '/api/option/model_pricing?model='+MODEL)['entries'][0]['configured']['ModelPrice'] == 6.5
            latest_old = op.api('GET', '/api/channel/111')
            assert all(latest_old.get(field) == old.get(field) for field in ['status','models','base_url','setting','group'])
            op.api('POST', '/api/channel/111/status', {'status': 2})
            old_disabled = True
            status, body = op.http('GET', '/v1/models', test_key)
            visible = {row['id'] for row in body.get('data', [])}
            assert status == 200 and MODEL in visible and not (OLD_MODELS & visible), 'Final model visibility mismatch'
            assert op.sql('SELECT used_quota FROM tokens WHERE id='+str(op.test_token_id)+';') == '0'
            assert set(old_containers) <= set(op.run('sudo -n docker ps --format "{{.Names}} {{.ID}}"').splitlines())
            assert op.run('sudo -n systemctl show flow-config -p MainPID --value') == config_pid
            op.clean_token()
            result = {'applied': True, **report, 'newChannel': new_channel, 'backup': op.backup,
                'paidGenerationSubmitted': False, 'existingProcessesUnchanged': True, 'verificationKeyRemoved': True}
            op.private_file('receipt.json', json.dumps(result).encode())
            print(json.dumps(result))
        except Exception:
            if new_channel is None:
                new_channel = op.sql_json("SELECT id FROM channels WHERE models='sd2.5-sss' AND base_url='"+BASE+"';")
            if new_channel: op.api('POST', f'/api/channel/{new_channel}/status', {'status': 2})
            if old_disabled: op.api('POST', '/api/channel/111/status', {'status': old['status']})
            if price_changed:
                current = op.api('GET', '/api/option/model_pricing?model='+MODEL)['entries'][0]
                if current['configured'].get('ModelPrice') == 6.5:
                    op.api('PATCH', '/api/option/model_pricing', {'changes': [{'model_name': MODEL,
                        'expected_version': current['version'], 'pricing': price['configured'] or {}}]})
            if group_changed:
                current = json.loads(op.sql("SELECT value FROM options WHERE key='UserUsableGroups';"))
                if current[GROUP] == DESCRIPTION:
                    current[GROUP] = previous_description
                    op.api('PUT', '/api/option/', {'key': 'UserUsableGroups', 'value': json.dumps(current, ensure_ascii=False)})
            raise
    finally:
        try: op.clean_token()
        finally: client.close()


if __name__ == '__main__':
    main()
