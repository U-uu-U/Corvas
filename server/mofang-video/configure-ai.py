"""Install the isolated New API task plugin and fixed CNY model prices."""
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import urllib.request

HERE = Path(__file__).resolve().parent
GROUP = 'Seedance 2.5 N-NB'
PLUGIN = 'ravenhash-mofang25'


def main():
    os.umask(0o077)
    specs = json.loads((HERE / 'models.json').read_text())
    incoming = json.load(sys.stdin)
    key = incoming['apiKey']
    assert isinstance(key, str) and len(key) >= 16
    info = json.loads(subprocess.check_output(['docker', 'inspect', 'postgres'], text=True))[0]
    env = dict(value.split('=', 1) for value in info['Config']['Env'] if '=' in value)
    user = env.get('POSTGRES_USER', 'postgres')
    command = ['docker', 'exec', '-i', 'postgres', 'psql', '-X', '-qAt', '-U', user, '-d', env.get('POSTGRES_DB', user), '-v', 'ON_ERROR_STOP=1']
    def query(sql):
        result = subprocess.run(command, input=sql, text=True, capture_output=True, timeout=30)
        if result.returncode:
            raise RuntimeError('New API database inspection failed')
        return json.loads(result.stdout)
    admin = query('SELECT row_to_json(u) FROM (SELECT id,access_token FROM users WHERE id=1 AND role=100) u;')
    assert admin and admin['access_token']
    def api(route, method='GET', body=None):
        request = urllib.request.Request('http://127.0.0.1:3000' + route, method=method,
            data=None if body is None else json.dumps(body, ensure_ascii=False).encode(), headers={
                'Authorization': 'Bearer ' + admin['access_token'], 'New-Api-User': str(admin['id']), 'Content-Type': 'application/json'})
        with urllib.request.urlopen(request, timeout=40) as response:
            value = json.load(response)
        if value.get('success') is not True:
            raise RuntimeError('New API operation rejected at ' + route)
        return value.get('data')
    existing = query("SELECT coalesce(json_agg(c),'[]') FROM (SELECT id,status,models FROM channels WHERE models LIKE '%sd2.5-n%') c;")
    assert not existing, 'Target route already exists; inspect before updating'
    options = query("SELECT json_object_agg(key,value) FROM options WHERE key IN ('GroupRatio','UserUsableGroups','AutoGroups','USDExchangeRate');")
    assert float(options['USDExchangeRate']) == 1
    values = {name: json.loads(options[name]) for name in ('GroupRatio', 'UserUsableGroups', 'AutoGroups')}
    assert GROUP not in values['GroupRatio']
    prices = {spec['model']: api('/api/option/model_pricing?model=' + spec['model'])['entries'][0] for spec in specs}
    assert all(not price['configured'] for price in prices.values())
    source = (HERE / 'newapi-plugin.mjs').read_text()
    receipt = {'site': 'ai', 'applied': False, 'models': [{'model': row['model'], 'saleCny': row['saleCny']} for row in specs]}
    if '--apply' not in sys.argv:
        print(json.dumps(receipt)); return
    backup = Path('/root/flow-canvas-operations') / ('mofang-ai-' + dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
    backup.mkdir(parents=True, mode=0o700)
    (backup / 'before.json').write_text(json.dumps({'options': options, 'prices': prices}))
    api('/api/plugin/task', 'POST', {'source': source, 'sourceSha256': hashlib.sha256(source.encode()).hexdigest(), 'enabled': True, 'remark': 'N/NB adapter; CNY per request'})
    checked = api('/api/plugin/task/' + PLUGIN + '/dryrun', 'POST', {'hook': 'buildSubmitRequest', 'args': [{
        'baseUrl': 'http://mofang-video-adapter:3016', 'apiKey': 'fixture', 'model': 'sd2.5-nb',
        'requestBody': {'prompt': 'fixture', 'duration': 4, 'resolution': '1080p'}}]})
    assert checked['body']['model'] == 'sd2.5-nb'
    values['GroupRatio'][GROUP] = 1
    values['UserUsableGroups'][GROUP] = 'Seedance 2.5 N / NB，8元 / 20元每次'
    if GROUP not in values['AutoGroups']:
        values['AutoGroups'].append(GROUP)
    for name, value in values.items():
        current = query("SELECT to_json(value) FROM options WHERE key='" + name + "';")
        assert current == options[name], 'Group settings changed concurrently'
        api('/api/option/', 'PUT', {'key': name, 'value': json.dumps(value, ensure_ascii=False)})
    api('/api/option/model_pricing', 'PATCH', {'changes': [{'model_name': row['model'], 'expected_version': prices[row['model']]['version'],
         'pricing': {'ModelPrice': row['saleCny']}} for row in specs]})
    api('/api/channel/', 'POST', {'mode': 'single', 'channel': {'type': 61, 'name': 'Seedance 2.5 N / NB', 'status': 1,
        'base_url': 'http://mofang-video-adapter:3016', 'key': key, 'models': ','.join(row['model'] for row in specs), 'group': GROUP,
        'priority': 0, 'weight': 1, 'auto_ban': 0, 'setting': json.dumps({'task_plugin_key': PLUGIN}), 'model_mapping': '{}',
        'remark': 'CNY 8 / 20 per request; 4-30 seconds; 30 image / 10 video / 10 audio references'}})
    for row in specs:
        price = api('/api/option/model_pricing?model=' + row['model'])['entries'][0]
        assert price['configured']['ModelPrice'] == row['saleCny']
        api('/api/models/', 'POST', {'model_name': row['model'], 'status': 1, 'sync_official': 0, 'name_rule': 0,
            'description': f"{row['label']}；{row['resolution']}；4-30秒；30图/10视频/10音频；{row['saleCny']}元/次。POST /v1/videos，GET /v1/videos/{{id}}。Bearer Key，JSON，字段 model/prompt/duration/aspect_ratio/resolution/image_refs/video_refs/audio_refs。",
            'endpoints': json.dumps({'openai-video': {'path': '/v1/videos', 'method': 'POST'}})})
    channel = query("SELECT row_to_json(c) FROM (SELECT id,status,models,\"group\" FROM channels WHERE name='Seedance 2.5 N / NB') c;")
    assert channel['status'] == 1 and channel['group'] == GROUP
    receipt.update(applied=True, channelId=channel['id'], backup=str(backup))
    (backup / 'receipt.json').write_text(json.dumps(receipt))
    print(json.dumps(receipt))


if __name__ == '__main__':
    main()
