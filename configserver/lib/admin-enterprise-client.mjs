export function initAdminEnterprise(document) {
    const window = document.defaultView;
    const card = document.getElementById('enterpriseSourceCard');
    const meta = document.getElementById('enterpriseSourceMeta');
    const syncBtn = document.getElementById('enterpriseSyncBtn');
    const status = document.getElementById('enterpriseSyncStatus');
    const unmatchedBox = document.getElementById('enterpriseUnmatchedBox');
    const rows = document.getElementById('enterpriseSyncRows');
    if (!card || !meta || !syncBtn || !rows) return;

    const BASE = document.documentElement?.dataset?.configBase || '';
    const csrf = document.querySelector('#configForm input[name="csrf"]')?.value || '';

    function setStatus(text, isError = false) {
        status.textContent = text || '';
        status.style.color = isError ? '#e7a1a1' : '#a2c9b1';
    }

    async function request(url, body) {
        const response = await window.fetch(`${BASE}${url}`, {
            credentials: 'same-origin',
            cache: 'no-store',
            ...(body !== undefined ? {
                method: 'POST',
                headers: { Accept: 'application/json', 'content-type': 'application/json', 'x-csrf-token': csrf },
                body: JSON.stringify(body)
            } : { headers: { Accept: 'application/json' } })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || `请求失败（HTTP ${response.status}）`);
        return data;
    }

    function addKv(label, value) {
        const box = document.createElement('div');
        box.className = 'enterprise-kv';
        const span = document.createElement('span');
        span.textContent = label;
        const strong = document.createElement('strong');
        strong.textContent = value;
        box.append(span, strong);
        meta.append(box);
    }

    function render(data) {
        meta.replaceChildren();
        addKv('企业站 Host', data.host || '--');
        addKv('同步分组 ID', Array.isArray(data.groupIds) && data.groupIds.length ? data.groupIds.join(', ') : '--');
        addKv('数据来源', data.fixture ? '离线快照 Fixture' : `${data.db?.user || 'canvas_config_ro'}@${data.db?.host || '--'}:${data.db?.port || 5432}/${data.db?.database || 'sub2api'}`);
        addKv('上次同步时间', data.lastSyncAt ? new Date(data.lastSyncAt).toLocaleString('zh-CN', { hour12: false }) : '尚未同步');
        const summaryText = data.summary
            ? `r${data.saved?.revision ?? 0} · 新增 ${data.summary.added} / 更新 ${data.summary.updated} / 已有 ${data.summary.unchanged}${data.summary.missingFromUpstream?.length ? ` / 下线 ${data.summary.missingFromUpstream.length}` : ''}`
            : '暂无同步记录';
        addKv('最近同步结果', summaryText);

        if (data.lastError) {
            setStatus(`上次同步异常：${data.lastError}`, true);
        }

        const unmatched = Array.isArray(data.unmatched) ? data.unmatched : [];
        if (unmatched.length) {
            unmatchedBox.hidden = false;
            unmatchedBox.textContent = `以下 ${unmatched.length} 个新增媒体模型未命中参数模板，已按安全策略默认禁用调用，请到「模型与渠道」补全参数后再开启：${unmatched.join(', ')}`;
        } else {
            unmatchedBox.hidden = true;
            unmatchedBox.textContent = '';
        }

        rows.replaceChildren();
        const items = Array.isArray(data.items) ? data.items : [];
        if (!items.length) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = 6;
            td.className = 'muted';
            td.textContent = '尚无同步模型明细，请点击上方按钮从企业站同步';
            tr.append(td);
            rows.append(tr);
            return;
        }
        const statusMap = { added: '新增', updated: '更新', unchanged: '已有' };
        for (const item of items) {
            const tr = document.createElement('tr');
            const modelTd = document.createElement('td');
            modelTd.className = 'mono';
            modelTd.textContent = item.modelId || '--';
            const kindTd = document.createElement('td');
            kindTd.textContent = item.kind || '--';
            const protoTd = document.createElement('td');
            protoTd.className = 'mono';
            protoTd.textContent = item.protocol || '--';
            const stateTd = document.createElement('td');
            stateTd.textContent = statusMap[item.status] || item.status || '--';
            const tplTd = document.createElement('td');
            tplTd.textContent = item.templateMatched ? '命中模板' : '未命中（默认禁用）';
            const enTd = document.createElement('td');
            enTd.textContent = item.enabled ? '启用' : '禁用';
            tr.append(modelTd, kindTd, protoTd, stateTd, tplTd, enTd);
            rows.append(tr);
        }
    }

    async function load() {
        try {
            const data = await request('/admin/enterprise-source');
            render(data);
        } catch (err) {
            setStatus(err.message, true);
        }
    }

    syncBtn.addEventListener('click', async () => {
        syncBtn.disabled = true;
        setStatus('正在从企业站只读快照同步到 CONFIG…');
        try {
            const data = await request('/admin/enterprise-source/sync', {});
            await load();
            if (data.changed === false) {
                setStatus('企业站模型与现行 CONFIG 一致，无需生成新版本');
            } else {
                setStatus(`同步完成：r${data.saved?.revision ?? 0}（共 ${data.saved?.modelCount ?? 0} 个模型），正在刷新…`);
                window.setTimeout(() => window.location.reload(), 600);
            }
        } catch (err) {
            setStatus(err.message, true);
        } finally {
            syncBtn.disabled = false;
        }
    });

    void load();
}

if (globalThis.document) initAdminEnterprise(globalThis.document);
