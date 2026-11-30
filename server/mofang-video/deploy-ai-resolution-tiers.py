"""Enable New API's screenshot tiers (480p/720p/1080p) without restarting New API."""
import argparse
import copy
import datetime as dt
import hashlib
import http.client
import json
import os
from pathlib import Path
import shlex
import time
import urllib.error
import uuid

import paramiko

HERE = Path(__file__).resolve().parent
KEY = 'ravenhash-mofang25'
CHANNEL_ID = 111
GROUP = 'Seedance 2.5 N-NB'
ADAPTER = 'mofang-video-adapter-v2'
BASE = 'http://mofang-video-adapter-v2:3017'
MODELS = ['sd2.5-n-480p', 'sd2.5-n', 'sd2.5-nb']
PRICES = {'sd2.5-n-480p': 6, 'sd2.5-n': 8, 'sd2.5-nb': 10}


class Deploy:
    def __init__(self, ssh):
        self.ssh = ssh
        self.transport = ssh.get_transport()
        self.token = ''
        self.step = 'preflight'
        self.channel = None
        self.plugin = None
        self.models = {}
        self.alias_deleted = None
        self.alias_restored = False
        self.alias_created = False
        self.prices = {}
        self.group_options = None
        self.channel_changed = False
        self.price_changed = False
        self.group_changed = False
        self.plugin_changed = False
        self.test_token_id = None
        self.test_token_name = None
        self.backup = ''

    def run(self, command):
        _, out, err = self.ssh.exec_command(command, timeout=40)
        value, error = out.read().decode().strip(), err.read().decode()
        if out.channel.recv_exit_status():
            raise RuntimeError(error[-700:] or 'Remote operation failed')
        return value

    def sql(self, statement):
        info = json.loads(self.run('sudo -n docker inspect postgres'))[0]
        env = dict(part.split('=', 1) for part in info['Config']['Env'] if '=' in part)
        user = env.get('POSTGRES_USER', 'postgres')
        database = env.get('POSTGRES_DB', user)
        return self.run(shlex.join(['sudo','-n','docker','exec','postgres','psql','-X','-qAt',
            '-U',user,'-d',database,'-c',statement]))

    def sql_json(self, statement):
        value = self.sql(statement)
        return json.loads(value) if value else None

    def http(self, method, path, token, body=None, user_id=None):
        channel = self.transport.open_channel('direct-tcpip', ('127.0.0.1',3000), ('127.0.0.1',0), timeout=15)
        connection = http.client.HTTPConnection('127.0.0.1', timeout=30)
        connection.sock = channel
        data = None if body is None else json.dumps(body,ensure_ascii=False).encode()
        headers = {'Authorization':'Bearer '+token}
        if user_id is not None: headers['New-Api-User'] = str(user_id)
        if data is not None: headers['Content-Type'] = 'application/json'
        try:
            connection.request(method,path,data,headers)
            response=connection.getresponse()
            return response.status,json.loads(response.read())
        finally: connection.close()

    def api(self, method, path, body=None):
        status, response = self.http(method,path,self.token,body,1)
        if status >= 400 or response.get('success') is False:
            raise RuntimeError(f'New API {method} {path} rejected ({status})')
        return response.get('data')

    def preflight(self):
        self.step='read New API admin identity'
        self.token=self.sql('SELECT access_token FROM users WHERE id=1 AND role=100;')
        if len(self.token)<20: raise RuntimeError('New API admin token is unavailable')
        self.step='verify channel 111 and its task state'
        self.channel=self.api('GET',f'/api/channel/{CHANNEL_ID}')
        if not self.channel or self.channel.get('id')!=CHANNEL_ID or self.channel.get('status')!=1:
            raise RuntimeError('New API channel 111 is not active')
        if self.channel.get('models')!='sd2.5-n,sd2.5-nb' or self.channel.get('base_url')!='http://mofang-video-adapter:3016':
            raise RuntimeError('New API channel 111 changed from the reviewed N/NB route')
        if self.channel.get('group')!=GROUP or json.loads(self.channel.get('setting') or '{}').get('task_plugin_key')!=KEY:
            raise RuntimeError('New API channel 111 group or plugin binding changed')
        unfinished=self.sql_json("SELECT count(*) FROM tasks WHERE channel_id=111 AND status NOT IN ('SUCCESS','FAILURE','CANCELED','CANCELLED','COMPLETED','DONE');")
        if unfinished: raise RuntimeError('New API channel 111 has unfinished tasks')
        self.plugin=self.sql_json("SELECT row_to_json(p) FROM (SELECT key,version,source,source_hash,enabled,active FROM task_plugins WHERE key='ravenhash-mofang25' AND active=true) p;")
        if not self.plugin or self.plugin.get('version')!='1.0.1' or not self.plugin.get('enabled'):
            raise RuntimeError('Active N/NB task plugin changed from v1.0.1')
        rows=self.sql_json("SELECT coalesce(json_agg(to_jsonb(m)),'[]'::json) FROM models m WHERE model_name IN ('sd2.5-n','sd2.5-nb') AND deleted_at IS NULL;") or []
        self.models={row['model_name']:row for row in rows}
        if set(self.models)!={'sd2.5-n','sd2.5-nb'}: raise RuntimeError('Active N/NB model metadata changed')
        for row in self.models.values(): row['api']=self.api('GET',f"/api/models/{row['id']}")
        aliases=self.sql_json("SELECT coalesce(json_agg(to_jsonb(m)),'[]'::json) FROM models m WHERE model_name='sd2.5-n-480p' AND deleted_at IS NOT NULL;") or []
        if len(aliases)>1: raise RuntimeError('Multiple deleted 480p aliases exist')
        self.alias_deleted=aliases[0] if aliases else None
        if self.alias_deleted:
            if self.alias_deleted.get('status')!=1: raise RuntimeError('Deleted 480p alias is disabled')
        elif self.sql_json("SELECT id FROM models WHERE model_name='sd2.5-n-480p' AND deleted_at IS NULL;"):
            raise RuntimeError('480p alias already exists and is not the reviewed soft-deleted draft')
        for model,expected in [('sd2.5-n',8),('sd2.5-nb',20)]:
            entry=self.api('GET','/api/option/model_pricing?model='+model)['entries'][0]
            if entry.get('configured',{}).get('ModelPrice')!=expected: raise RuntimeError('Existing model price changed: '+model)
            self.prices[model]=entry
        alias_entries=self.api('GET','/api/option/model_pricing?model=sd2.5-n-480p')['entries']
        if len(alias_entries)!=1: raise RuntimeError('Unexpected 480p pricing entry')
        configured=alias_entries[0].get('configured') or {}
        if isinstance(configured,str): configured=json.loads(configured) if configured else {}
        if configured.get('ModelPrice') is not None: raise RuntimeError('480p alias has an existing price')
        self.prices['sd2.5-n-480p']=alias_entries[0]
        self.group_options=self.sql_json("SELECT json_build_object('UserUsableGroups',(SELECT value FROM options WHERE key='UserUsableGroups'),'GroupRatio',(SELECT value FROM options WHERE key='GroupRatio'))::text;")
        if GROUP not in json.loads(self.group_options['UserUsableGroups']): raise RuntimeError('N/NB group missing')
        return {'channel':CHANNEL_ID,'models':['sd2.5-n-480p','sd2.5-n','sd2.5-nb'],
            'unfinishedTasks':0,'pricesBefore':{'sd2.5-n':8,'sd2.5-nb':20},'targetPrices':PRICES,
            'group':GROUP,'reusingSoftDeleted480pAlias':bool(self.alias_deleted)}

    def save_backup(self, report):
        self.backup='/root/flow-canvas-operations/mofang-ai-resolution-tiers-'+dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
        self.run('sudo -n install -d -m 700 '+shlex.quote(self.backup))
        state={'channel':{k:self.channel.get(k) for k in ('id','models','base_url','setting','remark')},
            'plugin':{k:self.plugin.get(k) for k in ('version','source_hash','enabled','active')},
            'prices':{k:v.get('configured') for k,v in self.prices.items()},
            'models':{k:{'id':v.get('id'),'description':v.get('description')} for k,v in self.models.items()},
            'deletedAlias':({'id':self.alias_deleted['id'],'deleted_at':self.alias_deleted['deleted_at'],
                'description':self.alias_deleted.get('description')} if self.alias_deleted else None),
            'groupOptions':self.group_options,'preflight':report}
        self.private_file('before.json',json.dumps(state,ensure_ascii=False,indent=2).encode())
        self.private_file('before-plugin.mjs',self.plugin['source'].encode())

    def private_file(self,name,data):
        temp='/tmp/corvas-tier-'+uuid.uuid4().hex
        with self.ssh.open_sftp() as sftp:
            with sftp.file(temp,'wb') as stream: stream.write(data)
            sftp.chmod(temp,0o600)
        try:self.run('sudo -n install -o root -g root -m 600 '+shlex.quote(temp)+' '+shlex.quote(self.backup+'/'+name))
        finally:
            with self.ssh.open_sftp() as sftp:
                try:sftp.remove(temp)
                except FileNotFoundError:pass

    def adapter(self):
        self.step='verify or start parallel tier adapter'
        exists=self.run("sudo -n docker ps -a --filter name=^/mofang-video-adapter-v2$ --format '{{.Names}}'")
        if exists:
            for name,source in [('adapter.py',HERE/'adapter.py'),('models.json',HERE/'models-ai.json')]:
                digest=self.run('sudo -n sha256sum /opt/corvas-mofang-video-v2/'+name).split()[0]
                if digest!=hashlib.sha256(source.read_bytes()).hexdigest(): raise RuntimeError('Parallel adapter source hash mismatch')
            health=json.loads(self.run('sudo -n docker exec mofang-video-adapter-v2 python -c '+shlex.quote("import urllib.request;print(urllib.request.urlopen('http://127.0.0.1:3017/health',timeout=3).read().decode())")))
            if not health.get('ok') or set(health.get('models',[]))!=set(MODELS): raise RuntimeError('Parallel adapter unhealthy')
        else:
            self.run('sudo -n install -d -m 755 /opt/corvas-mofang-video-v2')
            temp='/tmp/corvas-tier-'+uuid.uuid4().hex
            with self.ssh.open_sftp() as sftp:
                for name,source in [('adapter.py',HERE/'adapter.py'),('models.json',HERE/'models-ai.json')]:
                    sftp.put(str(source),temp+'-'+name)
                    self.run('sudo -n install -o root -g root -m 644 '+shlex.quote(temp+'-'+name)+' /opt/corvas-mofang-video-v2/'+name)
                    sftp.remove(temp+'-'+name)
            old=json.loads(self.run('sudo -n docker inspect mofang-video-adapter'))[0]
            mounts={m['Destination']:m['Source'] for m in old.get('Mounts',[])}
            network='new-api_new-api-network'
            if network not in old.get('NetworkSettings',{}).get('Networks',{}) or not {'/state','/media'}<=mounts.keys():
                raise RuntimeError('Old adapter network or shared mounts changed')
            args=['sudo','-n','docker','run','-d','--name','mofang-video-adapter-v2','--restart','unless-stopped','--network',network,
                '--user','1000:1000','--read-only','--memory','192m','--pids-limit','96','--cap-drop','ALL',
                '--security-opt','no-new-privileges:true','-e','PUBLIC_MEDIA='+BASE+'/media','-e','PORT=3017',
                '-v','/opt/corvas-mofang-video-v2/adapter.py:/app/adapter.py:ro','-v','/opt/corvas-mofang-video-v2/models.json:/app/models.json:ro',
                '-v',mounts['/state']+':/state','-v',mounts['/media']+':/media','-w','/app',old['Config']['Image'],'python','-B','adapter.py']
            self.run(shlex.join(args))
            for n in range(30):
                try:
                    health=json.loads(self.run('sudo -n docker exec mofang-video-adapter-v2 python -c '+shlex.quote("import urllib.request;print(urllib.request.urlopen('http://127.0.0.1:3017/health',timeout=3).read().decode())")))
                    if health.get('ok') and set(health.get('models',[]))==set(MODELS):break
                except Exception:
                    if n==29:raise
                    time.sleep(.5)
        probe="""import json,urllib.error,urllib.request
for model in ['sd2.5-n-480p','sd2.5-n','sd2.5-nb']:
 r=urllib.request.Request('http://127.0.0.1:3017/v1/videos',data=json.dumps({'model':model,'prompt':'validation only','duration':3}).encode(),headers={'Authorization':'Bearer fixture','Content-Type':'application/json'})
 try:urllib.request.urlopen(r,timeout=5)
 except urllib.error.HTTPError as e:
  body=json.loads(e.read());assert e.code==400 and '4 to 30' in body['error']['message'],(model,e.code,body)
 else:raise AssertionError(model+' accepted invalid duration')
"""
        self.run('sudo -n docker exec mofang-video-adapter-v2 python -c '+shlex.quote(probe))

    def activate_plugin(self):
        self.step='install and activate task plugin 1.1.0'
        source=(HERE/'newapi-plugin.mjs').read_text(encoding='utf-8');digest=hashlib.sha256(source.encode()).hexdigest()
        candidate=self.sql_json("SELECT row_to_json(p) FROM (SELECT source_hash FROM task_plugins WHERE key='ravenhash-mofang25' AND version='1.1.0') p;")
        if candidate and candidate.get('source_hash')!=digest:raise RuntimeError('A different plugin v1.1.0 exists')
        if not candidate:self.api('POST','/api/plugin/task',{'source':source,'sourceSha256':digest,'enabled':True,'remark':'Screenshot 480p/720p/1080p tiers at CNY 6/8/10'})
        self.api('POST',f'/api/plugin/task/{KEY}/activate',{'version':'1.1.0'});self.plugin_changed=True
        for model,res in zip(MODELS,['480p','720p','1080p']):
            dry=self.api('POST',f'/api/plugin/task/{KEY}/dryrun',{'hook':'buildSubmitRequest','args':[{'baseUrl':BASE,'apiKey':'fixture','model':model,'requestBody':{'prompt':'fixture','duration':4}}]})
            if dry.get('body',{}).get('resolution')!=res or dry['body'].get('model')!=model:raise RuntimeError('Plugin alias dry-run mismatch: '+model)

    def alias(self):
        self.step='restore or create 480p model alias'
        if self.alias_deleted:
            deleted=str(self.alias_deleted['deleted_at']).replace("'","''")
            result=self.sql("UPDATE models SET deleted_at=NULL WHERE id="+str(int(self.alias_deleted['id']))+" AND model_name='sd2.5-n-480p' AND deleted_at='"+deleted+"' RETURNING id;")
            if result!=str(int(self.alias_deleted['id'])):raise RuntimeError('Soft-deleted alias changed concurrently')
            self.alias_id=int(self.alias_deleted['id']);self.alias_restored=True
        else:
            created=self.api('POST','/api/models/',{'model_name':'sd2.5-n-480p','status':1,'sync_official':0,'name_rule':0,
                'description':'Seedance 2.5 N · 480p；6元/条。','endpoints':json.dumps({'openai-video':{'path':'/v1/videos','method':'POST'}})})
            self.alias_id=created.get('id');self.alias_created=True
        item=self.api('GET',f'/api/models/{self.alias_id}');item['description']='Seedance 2.5 N · 480p；4-30秒；30图/10视频/10音频；6元/条。POST /v1/videos，GET /v1/videos/{id}。';self.api('PUT','/api/models/',item)
        descriptions={'sd2.5-n':'Seedance 2.5 N · 720p；4-30秒；30图/10视频/10音频；8元/条。',
            'sd2.5-nb':'Seedance 2.5 N · 1080p；4-30秒；30图/10视频/10音频；10元/条。兼容旧名。'}
        for model,row in self.models.items():
            obj=copy.deepcopy(row['api']);obj['description']=descriptions[model];self.api('PUT','/api/models/',obj)

    def price_and_group(self):
        self.step='read price record for '+MODELS[0]
        versions={}
        for model in MODELS:
            entry=self.api('GET','/api/option/model_pricing?model='+model)['entries'][0]
            self.step='validate price record for '+model
            conf=entry.get('configured') or {}
            if isinstance(conf,str):conf=json.loads(conf) if conf else {}
            if model in self.prices:versions[model]=entry['version']
            else:
                if conf.get('ModelPrice') is not None:raise RuntimeError('480p alias has a configured price')
                versions[model]=entry['version']
        self.step='write three New API model prices'
        changes=[{'model_name':model,'expected_version':versions[model],
            'pricing':{'ModelPrice':PRICES[model]}} for model in MODELS]
        self.api('PATCH','/api/option/model_pricing',{'changes':changes})
        self.price_changed=True
        self.step='read New API group display metadata'
        groups=json.loads(self.sql("SELECT value FROM options WHERE key='UserUsableGroups';"))
        if GROUP not in groups:raise RuntimeError('Pricing group disappeared')
        groups[GROUP]='Seedance 2.5 N/NB：480p 6元/条、720p 8元/条、1080p 10元/条'
        self.step='write New API group display metadata'
        self.group_changed=True
        self.api('PUT','/api/option/',{'key':'UserUsableGroups','value':json.dumps(groups,ensure_ascii=False)})

    def switch_channel(self):
        self.step='switch New API channel 111'
        self.channel_changed=True
        self.api('PUT','/api/channel/',{'id':CHANNEL_ID,'models':','.join(MODELS),'base_url':BASE})
        row=self.api('GET',f'/api/channel/{CHANNEL_ID}')
        if row.get('status')!=1 or row.get('models')!=','.join(MODELS) or row.get('base_url')!=BASE:raise RuntimeError('Channel route verification failed')

    def verify(self):
        self.step='verify model list and invalid requests without billing'
        name='corvas-mofang-tier-'+uuid.uuid4().hex[:10];self.test_token_name=name
        self.api('POST','/api/token/',{'name':name,'expired_time':int(time.time())+600,'remain_quota':50000000,'unlimited_quota':False,'model_limits_enabled':True,'model_limits':','.join(MODELS),'allow_ips':'','group':GROUP})
        token=self.sql_json("SELECT row_to_json(t) FROM (SELECT id,key FROM tokens WHERE user_id=1 AND name='"+name+"' AND deleted_at IS NULL) t;")
        if not token:raise RuntimeError('Temporary verification key not created')
        self.test_token_id=token['id']; key=token['key'] if token['key'].startswith('sk-') else 'sk-'+token['key']
        status,models=self.http('GET','/v1/models',key)
        if status!=200 or not set(MODELS)<={row.get('id') for row in models.get('data',[])}:raise RuntimeError('Public model list check failed')
        for model in MODELS:
            status,body=self.http('POST','/v1/videos',key,{'model':model,'prompt':'validation only','duration':3})
            if status!=400 or '4 to 30' not in json.dumps(body):raise RuntimeError('Non-billable parameter check failed')
        if self.sql('SELECT used_quota FROM tokens WHERE id='+str(int(self.test_token_id))+';')!='0':raise RuntimeError('Validation key unexpectedly consumed quota')

    def clean_token(self):
        if self.test_token_id is None and self.test_token_name:
            token=self.sql_json("SELECT row_to_json(t) FROM (SELECT id FROM tokens WHERE user_id=1 AND name='"+self.test_token_name+"' AND deleted_at IS NULL) t;")
            self.test_token_id=token.get('id') if token else None
        if self.test_token_id is not None:
            try:self.api('DELETE','/api/token/'+str(int(self.test_token_id)))
            finally:self.test_token_id=None;self.test_token_name=None

    def rollback(self):
        problems=[]
        try:self.clean_token()
        except Exception:problems.append('verification key')
        if self.channel_changed:
            try:self.api('PUT','/api/channel/',{'id':CHANNEL_ID,'models':self.channel['models'],'base_url':self.channel['base_url']})
            except Exception:problems.append('channel')
        if self.price_changed:
            try:
                changes=[]
                for model,row in self.prices.items():
                    cur=self.api('GET','/api/option/model_pricing?model='+model)['entries'][0]
                    changes.append({'model_name':model,'expected_version':cur['version'],'pricing':row.get('configured') or {}})
                self.api('PATCH','/api/option/model_pricing',{'changes':changes})
            except Exception:problems.append('prices')
        if self.group_changed:
            try:self.api('PUT','/api/option/',{'key':'UserUsableGroups','value':json.dumps(json.loads(self.group_options['UserUsableGroups']),ensure_ascii=False)})
            except Exception:problems.append('group description')
        if self.plugin_changed:
            try:
                self.api('POST',f'/api/plugin/task/{KEY}/activate',{'version':self.plugin['version']})
                self.api('DELETE',f'/api/plugin/task/{KEY}/versions/1.1.0')
            except Exception:problems.append('plugin')
        for name,row in self.models.items():
            try:
                obj=self.api('GET',f"/api/models/{row['id']}");obj['description']=row['description'];self.api('PUT','/api/models/',obj)
            except Exception:problems.append('model '+name)
        if self.alias_restored and self.alias_deleted:
            try:
                stamp=str(self.alias_deleted['deleted_at']).replace("'","''")
                self.sql("UPDATE models SET deleted_at='"+stamp+"' WHERE id="+str(int(self.alias_deleted['id']))+" AND deleted_at IS NULL;")
            except Exception:problems.append('480p alias')
        if self.alias_created and self.alias_id:
            try:self.api('DELETE',f'/api/models/{int(self.alias_id)}?remove_from_channels=true&remove_pricing=true')
            except Exception:problems.append('new model alias')
        return problems

    def backup_save(self,report):
        self.backup='/root/flow-canvas-operations/mofang-ai-resolution-tiers-'+dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
        self.run('sudo -n install -d -m 700 '+shlex.quote(self.backup))
        state={'channel':{k:self.channel.get(k) for k in ('id','models','base_url','setting','remark')},
            'plugin':{k:self.plugin.get(k) for k in ('version','source_hash')},
            'prices':{k:v.get('configured') for k,v in self.prices.items()},
            'models':{k:{'id':v['id'],'description':v['description']} for k,v in self.models.items()},
            'deletedAlias':({'id':self.alias_deleted['id'],'deleted_at':self.alias_deleted['deleted_at']} if self.alias_deleted else None),
            'groupOptions':self.group_options,'preflight':report}
        self.private_file('before.json',json.dumps(state,ensure_ascii=False,indent=2).encode())
        self.private_file('before-plugin.mjs',self.plugin['source'].encode())

    def private_file(self,name,data):
        temp='/tmp/corvas-tier-'+uuid.uuid4().hex
        with self.ssh.open_sftp() as sftp:
            with sftp.file(temp,'wb') as stream:stream.write(data)
            sftp.chmod(temp,0o600)
        try:self.run('sudo -n install -o root -g root -m 600 '+shlex.quote(temp)+' '+shlex.quote(self.backup+'/'+name))
        finally:
            with self.ssh.open_sftp() as sftp:
                try:sftp.remove(temp)
                except FileNotFoundError:pass

    def apply(self,report):
        self.backup_save(report)
        try:
            self.adapter();self.activate_plugin();self.alias();self.price_and_group();self.switch_channel();self.verify()
            receipt={'applied':True,'channelId':CHANNEL_ID,'models':MODELS,'pricesCnyPerRequest':PRICES,'adapter':BASE,
                'newApiRestarted':False,'paidGenerationSubmitted':False,'oldAdapterPreserved':True,'backup':self.backup}
            self.private_file('receipt.json',json.dumps(receipt,ensure_ascii=False,indent=2).encode())
            return receipt
        except Exception as error:
            problems=self.rollback()
            message=f'Failed at {self.step} ({type(error).__name__}): {str(error)[:250]}. Scoped rollback ran.'
            if problems:message+=' Rollback attention: '+', '.join(problems)
            raise RuntimeError(message) from None
        finally:
            try:self.clean_token()
            except Exception:pass


def connect():
    key=os.environ.get('NEWAPI_SSH_KEY')
    if not key:raise RuntimeError('NEWAPI_SSH_KEY is required')
    client=paramiko.SSHClient();client.load_system_host_keys();client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    client.connect(os.getenv('NEWAPI_SSH_HOST','45.58.184.163'),port=int(os.getenv('NEWAPI_SSH_PORT','22')),
        username=os.getenv('NEWAPI_SSH_USER','debian'),key_filename=key,allow_agent=False,look_for_keys=False,
        timeout=25,banner_timeout=30,auth_timeout=25)
    return client


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--apply',action='store_true');args=parser.parse_args()
    ssh=connect();op=Deploy(ssh)
    try:
        report=op.preflight()
        if not args.apply:print(json.dumps({'apply':False,**report},ensure_ascii=False));return
        print(json.dumps(op.apply(report),ensure_ascii=False))
    finally:
        try:op.clean_token()
        except Exception:pass
        ssh.close()


if __name__=='__main__':
    try:main()
    except Exception as error:print(json.dumps({'success':False,'error':str(error)},ensure_ascii=False));raise SystemExit(1)
