export function initAdminSiteSources(document) {
    const window = document.defaultView;
    const form = document.getElementById('siteSourceForm');
    const rows = document.getElementById('siteSourceRows');
    const state = document.getElementById('siteSourcesState');
    const status = document.getElementById('siteSourceStatus');
    const saveBtn = document.getElementById('siteSaveBtn');
    const probeBtn = document.getElementById('siteProbeBtn');
    const resetBtn = document.getElementById('siteResetBtn');
    const probePanel = document.getElementById('siteProbePanel');
    const probeTitle = document.getElementById('siteProbeTitle');
    const probeWarnings = document.getElementById('siteProbeWarnings');
    const probeList = document.getElementById('siteProbeList');
    const selectAllBtn = document.getElementById('siteSelectAllBtn');
    const syncBtn = document.getElementById('siteSyncBtn');
    const enableUnmatched = document.getElementById('siteEnableUnmatched');
    if (!form || !rows) return;

    const BASE = document.documentElement?.dataset?.configBase || '';
    const csrf = document.querySelector('#configForm input[name="csrf"]')?.value || '';
    let savedSites = [];
    let lastProbeInput = null;
    let lastProbeItems = [];

    const setStatus = (text, isError = false) => {
        status.textContent = text || '';
        status.style.color = isError ? '#e7a1a1' : '#a2c9b1';
    };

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

    const ROLE_META = {
        personal: { label: '个人站', badge: 'personal' },
        enterprise: { label: '企业站', badge: 'enterprise' },
        'third-party': { label: '上游供应站', badge: 'legacy' }
    };

    function readForm() {
        return {
            id: form.elements.id.value.trim(),
            name: form.elements.name.value.trim(),
            baseUrl: form.elements.baseUrl.value.trim(),
            adapterType: form.elements.adapterType.value,
            role: form.elements.role?.value || 'enterprise',
            apiKey: form.elements.apiKey.value.trim()
        };
    }

    function fillForm(site = null) {
        form.elements.id.value = site?.id || '';
        form.elements.name.value = site?.name || '';
        form.elements.baseUrl.value = site?.baseUrl || '';
        form.elements.adapterType.value = site?.adapterType || 'auto';
        if (form.elements.role) form.elements.role.value = site?.role || 'enterprise';
        form.elements.apiKey.value = '';
    }

    function renderSites() {
        rows.replaceChildren();
        state.textContent = `${savedSites.length} 个已保存站点源`;
        if (!savedSites.length) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = 8;
            td.className = 'muted';
            td.textContent = '尚未保存站点源，可在上方直接输入 URL + API Key 打探针接入';
            tr.append(td);
            rows.append(tr);
            return;
        }
        for (const site of savedSites) {
            const tr = document.createElement('tr');
            const addCell = text => { const td = document.createElement('td'); td.textContent = text; tr.append(td); return td; };
            addCell(site.name);
            const roleTd = document.createElement('td');
            const roleInfo = ROLE_META[site.role] || ROLE_META.enterprise;
            const roleBadge = document.createElement('span');
            roleBadge.className = `badge ${roleInfo.badge}`;
            roleBadge.textContent = roleInfo.label;
            roleTd.append(roleBadge);
            tr.append(roleTd);
            addCell(site.host).className = 'mono';
            addCell(`${site.detectedAdapter || site.adapterType}${site.protocols?.length ? ` · ${site.protocols.join(', ')}` : ''}`);
            addCell(site.hasKey ? `已保存 (${site.maskedKey})` : '未配置');
            addCell(String(site.lastModelCount || 0));
            addCell(site.lastSyncedAt ? new Date(site.lastSyncedAt).toLocaleString('zh-CN', { hour12: false }) : '尚未同步');
            const actions = document.createElement('td');
            actions.className = 'row';
            const btnProbe = document.createElement('button');
            btnProbe.type = 'button';
            btnProbe.textContent = '拉取模型';
            btnProbe.addEventListener('click', () => { fillForm(site); void runProbe({ id: site.id }); });
            const btnEdit = document.createElement('button');
            btnEdit.type = 'button';
            btnEdit.textContent = '编辑';
            btnEdit.addEventListener('click', () => fillForm(site));
            const btnDel = document.createElement('button');
            btnDel.type = 'button';
            btnDel.className = 'danger';
            btnDel.textContent = '删除';
            btnDel.addEventListener('click', async () => {
                if (!window.confirm(`确认删除站点源 ${site.name}？（不会删除已发布的 CONFIG 模型）`)) return;
                try {
                    await request('/admin/site-sources', { action: 'remove', id: site.id });
                    setStatus(`已删除站点源 ${site.name}`);
                    await load();
                } catch (err) { setStatus(err.message, true); }
            });
            actions.append(btnProbe, btnEdit, btnDel);
            tr.append(actions);
            rows.append(tr);
        }
    }

    function renderProbePreview(data) {
        const { probe, summary, items } = data;
        lastProbeItems = items || [];
        probePanel.hidden = false;
        probeTitle.textContent = `${probe.host} · 识别为 ${probe.adapterType} · 协议 ${(probe.protocols || []).join(', ') || 'openai-chat'} · 新增 ${summary.added} / 更新 ${summary.updated} / 已有 ${summary.unchanged}`;
        const savedSite = lastProbeInput?.id ? savedSites.find(s => s.id === lastProbeInput.id) : null;
        const activeRole = savedSite?.role || lastProbeInput?.role || form.elements.role?.value || 'enterprise';
        const isUpstreamOnly = activeRole === 'third-party' || !lastProbeInput?.id;
        if (syncBtn) syncBtn.hidden = isUpstreamOnly;
        const notes = [...(probe.warnings || [])];
        if (isUpstreamOnly) notes.push('上游站点只能预览模型，请先在个人站/企业站后台接入为上游账号，再由 CONFIG 从个人站/企业站读取。');
        if (summary.unmatchedMedia) notes.push(`有 ${summary.unmatchedMedia} 个图/视频模型未命中内置参数模板，默认以禁用调用状态入库。`);
        if (summary.missingFromUpstream?.length) notes.push(`上游未返回但当前目录仍保留的旧模型：${summary.missingFromUpstream.slice(0, 8).join(', ')}`);
        probeWarnings.textContent = notes.join(' ');
        probeList.replaceChildren();
        const probeModelsById = new Map((probe.models || []).map(m => [m.modelId, m]));
        for (const item of lastProbeItems) {
            const row = document.createElement('div');
            row.className = 'site-probe-row';
            const label = document.createElement('label');
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.value = item.modelId;
            box.checked = item.kind === 'text' || item.templateMatched || item.status !== 'added';
            const name = document.createElement('span');
            name.className = 'mono';
            name.textContent = item.modelId;
            label.append(box, name);
            const badge = document.createElement('span');
            badge.className = `badge ${item.status === 'added' ? 'ok' : ''}`;
            badge.textContent = `${item.kind} · ${item.status === 'added' ? '新增' : item.status === 'updated' ? '更新' : '已有'}`;
            const modelInfo = probeModelsById.get(item.modelId);
            const metaParts = [item.protocol];
            if (modelInfo?.relayCaps?.seconds?.length) metaParts.push(`${modelInfo.relayCaps.seconds.join('/')}s`);
            if (modelInfo?.tierLabels?.length) metaParts.push(modelInfo.tierLabels.join('/'));
            if (modelInfo?.pricing?.status === 'known') metaParts.push(`${modelInfo.pricing.amount} ${modelInfo.pricing.currency}`);
            if (!item.templateMatched) metaParts.push('待补全模板');
            const meta = document.createElement('span');
            meta.className = 'site-probe-meta';
            meta.textContent = metaParts.join(' · ');
            row.append(label, badge, meta);
            probeList.append(row);
        }
    }

    async function load() {
        try {
            const data = await request('/admin/site-sources');
            savedSites = data.sites || [];
            renderSites();
        } catch (err) {
            state.textContent = err.message;
        }
    }

    async function runProbe(override = null) {
        const input = override || readForm();
        if (!input.id && !input.baseUrl) { setStatus('请先填写站点 URL', true); return; }
        probeBtn.disabled = true;
        setStatus('正在执行只读探针…');
        try {
            const data = await request('/admin/site-sources/probe', input);
            lastProbeInput = input;
            renderProbePreview(data);
            setStatus(`探针完成：共发现 ${data.probe.models.length} 个模型`);
            await load();
        } catch (err) {
            setStatus(err.message, true);
        } finally {
            probeBtn.disabled = false;
        }
    }

    saveBtn?.addEventListener('click', async () => {
        const input = readForm();
        if (!input.baseUrl) { setStatus('请先填写站点 URL', true); return; }
        saveBtn.disabled = true;
        try {
            const saved = await request('/admin/site-sources', { action: 'save', ...input });
            fillForm(saved.site);
            setStatus(`站点源 ${saved.site.name} 已保存`);
            await load();
        } catch (err) { setStatus(err.message, true); }
        finally { saveBtn.disabled = false; }
    });

    probeBtn?.addEventListener('click', () => { void runProbe(); });
    resetBtn?.addEventListener('click', () => { fillForm(null); probePanel.hidden = true; setStatus(''); });

    selectAllBtn?.addEventListener('click', () => {
        const boxes = [...probeList.querySelectorAll('input[type="checkbox"]')];
        const shouldCheck = boxes.some(b => !b.checked);
        boxes.forEach(b => { b.checked = shouldCheck; });
    });

    syncBtn?.addEventListener('click', async () => {
        if (!lastProbeInput) return;
        const selectedModelIds = [...probeList.querySelectorAll('input[type="checkbox"]:checked')].map(b => b.value);
        if (!selectedModelIds.length) { setStatus('请至少选择一个要同步的模型', true); return; }
        syncBtn.disabled = true;
        setStatus('正在校验并发布到 CONFIG…');
        try {
            const result = await request('/admin/site-sources/sync', {
                ...lastProbeInput,
                selectedModelIds,
                enableUnmatchedMedia: Boolean(enableUnmatched?.checked)
            });
            setStatus(`已发布 r${result.saved.revision}（共 ${result.saved.modelCount} 个模型），即将刷新页面…`);
            window.setTimeout(() => window.location.reload(), 600);
        } catch (err) {
            setStatus(err.message, true);
        } finally {
            syncBtn.disabled = false;
        }
    });

    void load();
}

if (globalThis.document) initAdminSiteSources(globalThis.document);
