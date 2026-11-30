"""Publish the screenshot-tier Seedance 2.5 API guide to New API model metadata."""
import argparse
import hashlib
import json
from pathlib import Path
import runpy
import shlex

ROOT = Path(__file__).resolve().parents[1]
DOCUMENT = ROOT / 'docs/api/newapi-mofang-seedance25.md'
PLUGIN_KEY = 'ravenhash-mofang25'
MODELS = ['sd2.5-n-480p', 'sd2.5-n', 'sd2.5-nb']
PRICES = {'sd2.5-n-480p': 6, 'sd2.5-n': 8, 'sd2.5-nb': 10}
CHANNEL_ID = 111

REMOTE = r'''
import datetime, hashlib, json, os, pathlib, subprocess, sys, urllib.request, urllib.error
os.umask(0o077)
payload = json.load(sys.stdin)
assert hashlib.sha256(payload['description'].encode()).hexdigest() == payload['sha256']
assert payload['pluginSha256']
info = json.loads(subprocess.check_output(['docker','inspect','postgres'],text=True))[0]
env = dict(item.split('=',1) for item in info['Config']['Env'] if '=' in item)
user = env.get('POSTGRES_USER','postgres')
command = ['docker','exec','-i','postgres','psql','-X','-qAt','-U',user,'-d',env.get('POSTGRES_DB',user),'-v','ON_ERROR_STOP=1']
def query(sql):
    result = subprocess.run(command,input=sql,text=True,capture_output=True,timeout=25)
    if result.returncode: raise RuntimeError('New API metadata preflight failed')
    return json.loads(result.stdout)
admin = query("SELECT row_to_json(a) FROM (SELECT id,access_token FROM users WHERE id=1 AND role=100) a;")
assert admin and admin['access_token']
def api(route,method='GET',body=None):
    req=urllib.request.Request('http://127.0.0.1:3000'+route,
        data=None if body is None else json.dumps(body,ensure_ascii=False).encode(),
        method=method,headers={'Authorization':'Bearer '+admin['access_token'],'New-Api-User':str(admin['id']),
        'Content-Type':'application/json'})
    with urllib.request.urlopen(req,timeout=30) as response: result=json.load(response)
    if result.get('success') is not True: raise RuntimeError('New API rejected model documentation update')
    return result.get('data')
channel=query("SELECT row_to_json(c) FROM (SELECT id,status,models,base_url,setting FROM channels WHERE id=111) c;")
assert channel and channel['status']==1 and channel['models']==','.join(payload['models'])
assert channel['base_url']=='http://mofang-video-adapter-v2:3017'
assert json.loads(channel['setting']).get('task_plugin_key')==payload['pluginKey']
plugin=query("SELECT row_to_json(p) FROM (SELECT source_hash,version,enabled,active FROM task_plugins WHERE key='ravenhash-mofang25' AND active=true) p;")
assert plugin and plugin['version']=='1.1.0' and plugin['enabled'] and plugin['source_hash']==payload['pluginSha256']
before=[]
for model in payload['models']:
    row=query("SELECT row_to_json(m) FROM (SELECT * FROM models WHERE model_name='"+model+"' AND deleted_at IS NULL) m;")
    assert row, 'Active model metadata missing: '+model
    before.append(row)
prices={}
for model in payload['models']:
    price=api('/api/option/model_pricing?model='+model)['entries']
    assert len(price)==1 and price[0]['configured'].get('ModelPrice')==payload['prices'][model]
    prices[model]=price[0]['configured']
receipt={'models':payload['models'],'operation':'update','sha256':payload['sha256'],'applied':False}
if payload['apply']:
    backup=pathlib.Path('/root/flow-canvas-operations')/('newapi-mofang-doc-'+datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
    backup.mkdir(parents=True,mode=0o700)
    (backup/'before.json').write_text(json.dumps(before,ensure_ascii=False),encoding='utf-8')
    (backup/'document.md').write_text(payload['description'],encoding='utf-8')
    descriptions=payload['descriptions']
    try:
        for row in before:
            model=row['model_name']; current=api('/api/models/'+str(row['id']))
            current['description']=descriptions[model]
            api('/api/models/','PUT',current)
        after=[]
        for row in before:
            current=query("SELECT row_to_json(m) FROM (SELECT * FROM models WHERE id="+str(row['id'])+" AND deleted_at IS NULL) m;")
            assert current and current['description']==descriptions[row['model_name']]
            for key,value in row.items():
                if key not in ['description','updated_time']:
                    assert current[key]==value, 'Unrelated metadata changed: '+key
            after.append(current)
        for model in payload['models']:
            price=api('/api/option/model_pricing?model='+model)['entries'][0]
            assert price['configured'].get('ModelPrice')==payload['prices'][model]
        channel_after=query("SELECT row_to_json(c) FROM (SELECT id,status,models,base_url,setting FROM channels WHERE id=111) c;")
        assert channel_after==channel, 'Channel changed during documentation publication'
        plugin_after=query("SELECT row_to_json(p) FROM (SELECT source_hash,version,enabled,active FROM task_plugins WHERE key='ravenhash-mofang25' AND active=true) p;")
        assert plugin_after==plugin, 'Plugin changed during documentation publication'
    except Exception:
        for row in before:
            try:
                current=api('/api/models/'+str(row['id']))
                current['description']=row['description']
                api('/api/models/','PUT',current)
            except Exception: pass
        raise
    receipt.update(applied=True,backup=str(backup),modelIds={row['model_name']:row['id'] for row in after})
    (backup/'receipt.json').write_text(json.dumps(receipt,ensure_ascii=False),encoding='utf-8')
print(json.dumps(receipt,ensure_ascii=False))
'''


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true', help='Update only the New API model descriptions')
    args = parser.parse_args()
    description = DOCUMENT.read_text(encoding='utf-8')
    plugin_source = (ROOT / 'server/mofang-video/newapi-plugin.mjs').read_text(encoding='utf-8')
    digest = hashlib.sha256(description.encode()).hexdigest()
    plugin_digest = hashlib.sha256(plugin_source.encode()).hexdigest()
    payload = {
        'description': description,
        'sha256': digest,
        'pluginSha256': plugin_digest,
        'pluginKey': PLUGIN_KEY,
        'models': MODELS,
        'prices': PRICES,
        'descriptions': {
            'sd2.5-n-480p': 'Seedance 2.5 N · 480p；固定 480p；4-30 秒；30 图/10 视频/10 音频参考；6 元/条。API 接入说明见下方完整文档。',
            'sd2.5-n': 'Seedance 2.5 N · 720p；固定 720p；4-30 秒；30 图/10 视频/10 音频参考；8 元/条。API 接入说明见下方完整文档。',
            'sd2.5-nb': 'Seedance 2.5 N · 1080p；固定 1080p；4-30 秒；30 图/10 视频/10 音频参考；10 元/条。兼容旧模型名。API 接入说明见下方完整文档。'
        },
        'apply': args.apply
    }
    helper = runpy.run_path(str(ROOT / 'scripts/config-channel-control.py'))
    client = helper['connect']()
    try:
        stdin, stdout, stderr = client.exec_command('python3 -c ' + shlex.quote(REMOTE), timeout=90)
        stdin.write(json.dumps(payload, ensure_ascii=False).encode('utf-8'))
        stdin.channel.shutdown_write()
        output, error = stdout.read().decode(), stderr.read().decode()
        if stdout.channel.recv_exit_status():
            raise RuntimeError(error[-1600:] or 'New API documentation publication failed')
        print(output, end='')
    finally:
        client.close()


if __name__ == '__main__':
    main()
