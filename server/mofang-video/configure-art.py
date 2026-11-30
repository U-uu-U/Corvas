"""Add only the two N/NB routes on the CNY art relay."""
import copy
import datetime as dt
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys

HERE = Path(__file__).resolve().parent
H = runpy.run_path(str(HERE / 'catalog-helper.py'))
SPECS = json.loads((HERE / 'models.json').read_text())
ADAPTER = 'http://mofang-video-adapter:3016'


def main():
    os.umask(0o077)
    psql = ['docker', 'exec', '-i', 'tokensbyte-postgres', 'psql', '-X', '-qAt', '-U', 'tokensapi', '-d', 'tokensapi', '-v', 'ON_ERROR_STOP=1']
    def query(sql):
        result = subprocess.run(psql, input=sql, text=True, capture_output=True, timeout=40)
        if result.returncode:
            raise RuntimeError('Database operation failed; private SQL withheld')
        return result.stdout.strip()
    before = json.loads(query(H['snapshot_sql']()))
    assert before['currency']['default_currency'] == 'CNY'
    targets = {spec['model'] for spec in SPECS}
    existing = [row for row in before['models'] if row['model_id'] in targets]
    if existing:
        assert len(existing) == 2, 'Partial prior deployment; inspect before continuing'
        for spec in SPECS:
            model = H['one'](existing, lambda row: row['model_id'] == spec['model'], 'Missing model')
            billing = H['one'](before['billing_rules'], lambda row: row['id'] == model['billing_rule_id'], 'Missing billing')
            assert billing['fixed_rate'] == spec['saleCny'] and model['pre_deduction'] == spec['saleCny']
        print(json.dumps({'site': 'art', 'unchanged': True})); return
    source = H['one'](before['models'], lambda row: row['model_id'] == 'sd2.5-route1', 'Source model missing')
    channel = H['one'](before['channels'], lambda row: row['id'] == 4, 'Source channel missing')
    rule = H['one'](before['billing_rules'], lambda row: row['id'] == source['billing_rule_id'], 'Source billing missing')
    assert source['is_active'] == channel['status'] == rule['is_active'] == 1
    assert rule['billing_type'] == 'requests' and rule['billing_rule'] == 'fixed'
    assert source['forward_rule_ids'] == '[37]'
    next_id = lambda table: max(row['id'] for row in before[table]) + 1
    mid = max(int(row['mid']) for row in before['models']) + 1
    now = dt.datetime.now(dt.timezone.utc).isoformat()
    after = copy.deepcopy(before); additions = []
    for index, spec in enumerate(SPECS):
        billing = copy.deepcopy(rule)
        billing.update(id=next_id('billing_rules') + index, pid='', name=spec['label'] + ' CNY ' + str(spec['saleCny']) + '/request',
                       fixed_rate=spec['saleCny'], duration_rate=0, prompt_rate=0, completion_rate=0, cached_rate=0,
                       claude_cache_creation_rate=0, claude_cache_read_rate=0, pricing_type='custom', pricing_tiers='[]',
                       is_system=0, is_active=1, extended_config=json.dumps({'supported_models': [spec['model']], 'enable_time_multipliers': False, 'time_multipliers': []}),
                       created_at=now, updated_at=now)
        model = copy.deepcopy(source)
        model.update(id=next_id('models') + index, mid=str(mid + index), model_id=spec['model'], original_id=spec['model'], model_id_alias='',
                     name=spec['label'], description=f"{spec['resolution']}; 4-30 seconds; 30 images / 10 videos / 10 audios; CNY {spec['saleCny']}/request",
                     remark='N/NB per-request route; 2026-10-19', billing_rule_id=billing['id'], pre_deduction=spec['saleCny'],
                     is_system=0, site_discount=1, global_discount=1, site_discount_enabled=0, global_discount_enabled=0, group_ratios='{}',
                     created_at=now, updated_at=now)
        after['billing_rules'].append(billing); after['models'].append(model)
        additions.append({'model': spec['model'], 'mid': model['mid'], 'saleCny': spec['saleCny'], 'billingRuleId': billing['id']})
    target = copy.deepcopy(channel)
    target.update(id=next_id('channels'), name='Seedance 2.5 N/NB', base_url=ADAPTER, models=json.dumps([row['mid'] for row in additions]),
                  model_mapping=json.dumps({model: model for model in targets}), preset_id=None, config='{}', balance=None, rate=1,
                  priority=0, weight=1, created_at=now, updated_at=now)
    for field in target:
        if field.endswith('_used'):
            target[field] = 0
    after['channels'].append(target)
    def migration(apply):
        sql = ['BEGIN;', "SET LOCAL lock_timeout='5s';", "SET LOCAL statement_timeout='30s';",
               'LOCK TABLE ' + ','.join((*H['TABLES'], 'settings')) + ' IN SHARE ROW EXCLUSIVE MODE;', *H['guard_catalog'](before)]
        for table in ('billing_rules', 'models', 'channels'):
            prior = {row['id'] for row in before[table]}
            for row in after[table]:
                if row['id'] not in prior:
                    sql.append(f"INSERT INTO {table} SELECT * FROM jsonb_populate_record(NULL::{table},{H['literal'](json.dumps(row))}::jsonb);")
        sql += H['guard_catalog'](after)
        if apply:
            for table in ('billing_rules', 'models', 'channels'):
                sql.append(f"SELECT setval(pg_get_serial_sequence('{table}','id'),greatest((SELECT max(id) FROM {table}),nextval(pg_get_serial_sequence('{table}','id'))));")
        else:
            sql.append(H['snapshot_sql']())
        return '\n'.join(sql + ['COMMIT;' if apply else 'ROLLBACK;'])
    H['verify'](after, json.loads(query(migration(False))))
    H['verify'](before, json.loads(query(H['snapshot_sql']())))
    receipt = {'site': 'art', 'previewPassed': True, 'applied': False, 'models': additions, 'channelId': target['id']}
    if '--apply' in sys.argv:
        backup = Path('/root/flow-canvas-operations') / ('mofang-video-' + dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
        backup.mkdir(parents=True, mode=0o700)
        (backup / 'before.json').write_text(json.dumps(before))
        (backup / 'migration.sql').write_text(migration(True))
        query(migration(True))
        H['verify'](after, json.loads(query(H['snapshot_sql']())))
        receipt.update(applied=True, backup=str(backup))
        (backup / 'receipt.json').write_text(json.dumps(receipt))
    print(json.dumps(receipt))


if __name__ == '__main__':
    main()
