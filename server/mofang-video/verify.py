"""Non-billable public-route validation. The deliberately invalid duration stops in our adapter."""
import json
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid

site = sys.argv[1]
assert site in ('art', 'ai')
container = 'tokensbyte-postgres' if site == 'art' else 'postgres'
info = json.loads(subprocess.check_output(['docker', 'inspect', container], text=True))[0]
env = dict(value.split('=', 1) for value in info['Config']['Env'] if '=' in value)
user = env.get('POSTGRES_USER', 'postgres')
command = ['docker', 'exec', '-i', container, 'psql', '-X', '-qAt', '-U', user, '-d', env.get('POSTGRES_DB', user), '-v', 'ON_ERROR_STOP=1']


def query(sql):
    result = subprocess.run(command, input=sql, text=True, capture_output=True, timeout=30)
    if result.returncode:
        raise RuntimeError('Verification database lookup failed')
    return json.loads(result.stdout)


def request(base, route, key, body=None, method=None, headers=None):
    request = urllib.request.Request(base + route, data=None if body is None else json.dumps(body).encode(), method=method,
        headers={'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json', **(headers or {})})
    try:
        with urllib.request.urlopen(request, timeout=35) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        try:
            body = json.load(error)
        except ValueError:
            body = {}
        return error.code, body


token_id = None
admin = None
if site == 'ai':
    admin = query('SELECT row_to_json(u) FROM (SELECT id,access_token FROM users WHERE id=1 AND role=100) u;')
    def manage(route, body=None, method=None):
        status, value = request('http://127.0.0.1:3000', route, admin['access_token'], body, method, {'New-Api-User': str(admin['id'])})
        assert status == 200 and value.get('success'), 'Verification token management failed'
        return value
    name = 'corvas-mofang-verify-' + uuid.uuid4().hex[:12]
    manage('/api/token/', {'name': name, 'expired_time': int(time.time()) + 600, 'remain_quota': 50000000,
        'unlimited_quota': False, 'model_limits_enabled': True, 'model_limits': 'sd2.5-n,sd2.5-nb',
        'allow_ips': '', 'group': 'Seedance 2.5 N-NB'}, 'POST')
    token = query("SELECT row_to_json(t) FROM (SELECT id,key FROM tokens WHERE user_id=1 AND name='" + name + "' AND deleted_at IS NULL) t;")
    token_id = token['id']; key = token['key']
    if not key.startswith('sk-'):
        key = 'sk-' + key
else:
    token = query("SELECT row_to_json(t) FROM (SELECT token_key FROM api_tokens WHERE user_id IN (SELECT id FROM users WHERE role IN ('admin','superadmin')) AND is_active=1 AND (expires_at IS NULL OR expires_at>now()) AND (allowed_models IS NULL OR allowed_models::text IN ('[]','', '{}')) ORDER BY id LIMIT 1) t;")
    assert token, 'Existing unrestricted administrator test token unavailable'
    key = token['token_key']
try:
    base = 'https://' + ('art' if site == 'art' else 'ai') + '.ravenhash.org'
    headers = {'X-Playground': '1'} if site == 'art' else {}
    status, models = request(base, '/v1/models', key, headers=headers)
    assert status == 200
    visible = {row.get('id') for row in models.get('data', [])}
    assert {'sd2.5-n', 'sd2.5-nb'} <= visible
    results = []
    paths = ['/v1/video/generations'] if site == 'art' else ['/v1/videos', '/v1/video/generations']
    for model in ('sd2.5-n', 'sd2.5-nb'):
        for route in paths:
            code, body = request(base, route, key, {'model': model, 'prompt': 'Parameter validation only', 'duration': 3}, headers=headers)
            results.append({'model': model, 'route': route, 'http': code, 'durationRejected': '4 to 30' in json.dumps(body)})
            if code != 400 or not results[-1]['durationRejected']:
                print(json.dumps({'site': site, 'http': code, 'diagnostic': json.dumps(body).replace(key, '[redacted]')[:1500]}))
            assert code == 400 and results[-1]['durationRejected'], 'Public request did not reach expected parameter validation'
    if token_id:
        used = query('SELECT to_json(used_quota) FROM tokens WHERE id=' + str(token_id) + ';')
        assert used == 0, 'Unexpected test token usage'
    print(json.dumps({'site': site, 'modelsVisible': True, 'parameterMessagesPassed': all(item['durationRejected'] for item in results), 'checks': results, 'paidGenerationSubmitted': False}))
finally:
    if token_id:
        manage('/api/token/' + str(token_id), method='DELETE')
