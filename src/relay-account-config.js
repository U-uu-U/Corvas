import { catalogProviderKinds, expandCatalogProviders, getCatalogProviderEntries, isRemoteCatalog } from '../shared/model-catalog.mjs';
import relaySites from '../shared/relay-sites.cjs';
const { IMPORTABLE_SITES: SITES, accountError } = relaySites;

export function mergeRelayAccount(config, catalog, account, { selectDefault = true, allowUnavailable = false } = {}) {
    if (!Object.hasOwn(SITES, account?.site) || !/^[A-Za-z0-9_-]{1,160}$/.test(account.userId || '')
        || !/^\d+$/.test(account.tokenId || '') || !/^sk-[A-Za-z0-9_-]{8,500}$/.test(account.apiKey || '')) {
        throw new Error('Invalid relay account');
    }
    if (!isRemoteCatalog(catalog)) throw accountError('RELAY_CATALOG_UNAVAILABLE');
    const endpoint = `${SITES[account.site].origin}/v1`;
    const kinds = catalogProviderKinds(catalog, endpoint);
    if (!kinds.length) throw accountError('RELAY_CATALOG_UNAVAILABLE');
    const providers = [...(config.providers || [])];
    const globalConfig = { ...config.globalConfig };
    let imported = 0;
    for (const capability of kinds) {
        const index = providers.findIndex(provider => provider.relayAccount?.site === account.site
            && provider.relayAccount?.userId === account.userId && provider.relayAccount?.tokenId === account.tokenId
            && provider.capability === capability);
        const previous = providers[index];
        const modelAvailability = Array.isArray(account.modelAvailability?.models) ? account.modelAvailability
            : previous?.apiKey === account.apiKey && previous?.endpoint === endpoint ? previous.modelAvailability : undefined;
        const rateMultiplier = Number.isFinite(Number(account.rateMultiplier)) && Number(account.rateMultiplier) > 0
            ? Number(Number(account.rateMultiplier).toFixed(6))
            : previous?.apiKey === account.apiKey && previous?.endpoint === endpoint ? previous?.relayAccount?.rateMultiplier : undefined;
        const entries = getCatalogProviderEntries(catalog, { endpoint, capability })
            .filter(entry => !modelAvailability || modelAvailability.models.includes(entry.catalog.model));
        if (modelAvailability && !entries.length) {
            // Keep saved identities for existing nodes, but do not invent another model role for this key.
            if (previous) providers[index] = { ...previous, apiKey: account.apiKey, modelAvailability,
                relayAccount: { ...previous.relayAccount, tokenName: account.tokenName || '', username: account.username || '', group: account.group || '',
                    ...(rateMultiplier !== undefined ? { rateMultiplier } : {}) } };
            continue;
        }
        imported++;
        const preferred = entries.find(entry => entry.catalog.model === previous?.model)
            || entries.find(entry => entry.id === catalog.defaultModels?.[capability]) || entries[0];
        const provider = { ...previous, id: previous?.id || `relay-${account.site}-${account.userId}-key-${account.tokenId}-${capability}`,
            name: previous?.name || `${SITES[account.site].name} · ${account.tokenName || account.username || `Key ${account.tokenId}`}`,
            type: 'openai', capability, endpoint, apiKey: account.apiKey, modelCatalog: 'remote',
            modelAvailability,
            model: preferred?.catalog.model || '', models: [],
            relayAccount: { site: account.site, userId: account.userId, tokenId: account.tokenId,
                tokenName: account.tokenName || '', username: account.username || '', group: account.group || '',
                ...(rateMultiplier !== undefined ? { rateMultiplier } : {}) } };
        if (index >= 0) providers[index] = provider;
        else {
            if (providers.length >= 100) throw accountError('RELAY_ACCOUNT_LIMIT');
            if (providers.some(existing => existing.id === provider.id)) throw new Error('API account identity conflict');
            providers.push(provider);
        }
        const key = `${capability}ProviderId`;
        const currentAvailable = expandCatalogProviders(catalog, providers, { includeHidden: true })
            .some(option => option.id === globalConfig[key] || option.sourceProviderId === globalConfig[key]);
        if ((selectDefault || !currentAvailable) && (!currentAvailable
            || globalConfig[key] !== provider.id && !String(globalConfig[key] || '').startsWith(`${provider.id}::model:`))) {
            globalConfig[key] = provider.id;
            if (capability === 'video') globalConfig.videoProviderSelection = 'catalog';
        }
    }
    if (!imported && !allowUnavailable) throw accountError('RELAY_NO_MODELS');
    return { ...config, providers, globalConfig };
}

export function mergeRelayAccounts(config, catalog, accounts) {
    if (!Array.isArray(accounts) || !accounts.length || accounts.length > 100) throw new Error('Invalid relay account selection');
    return accounts.reduce((next, account, index) => mergeRelayAccount(next, catalog, account, { selectDefault: index === 0 }), config);
}

export function synchronizeRelayAccounts(config, catalog, selection) {
    const { mode, site, userId, accounts, tokenIds, unavailableTokens = [] } = selection || {};
    const validId = id => typeof id === 'string' && /^\d+$/.test(id);
    if (!['selection', 'refresh'].includes(mode) || !Object.hasOwn(SITES, site) || !/^[A-Za-z0-9_-]{1,160}$/.test(userId || '')
        || !Array.isArray(accounts) || !Array.isArray(tokenIds) || tokenIds.length > 100 || !tokenIds.every(validId)
        || new Set(tokenIds).size !== tokenIds.length || !Array.isArray(unavailableTokens)
        || unavailableTokens.some(token => !validId(token?.id) || !tokenIds.includes(token.id))
        || accounts.some(account => account.site !== site || account.userId !== userId || !tokenIds.includes(account.tokenId))
        || new Set(accounts.map(account => account.tokenId)).size !== accounts.length) throw new Error('Invalid relay selection');
    const unavailable = new Map(unavailableTokens.map(token => [token.id, String(token.reason || '站点 Key 已失效').slice(0, 120)]));
    if (mode === 'selection' && unavailable.size || tokenIds.some(id =>
        !accounts.some(account => account.tokenId === id) && !unavailable.has(id))) throw new Error('Incomplete relay selection');
    const scope = provider => provider.relayAccount?.site === site && provider.relayAccount.userId === userId;
    if (mode === 'refresh' && tokenIds.some(id => !(config.providers || []).some(provider => scope(provider) && provider.relayAccount.tokenId === id))) {
        throw new Error('Refresh cannot import an unselected Key');
    }
    let next = { ...config, providers: [...(config.providers || [])], globalConfig: { ...config.globalConfig } };
    for (const [index, account] of accounts.entries()) {
        next = mergeRelayAccount(next, catalog, account, { selectDefault: mode === 'selection' && index === 0, allowUnavailable: mode === 'refresh' });
    }
    next.providers = next.providers.map(provider => {
        if (!scope(provider) || mode === 'refresh' && !tokenIds.includes(provider.relayAccount.tokenId)) return provider;
        const id = provider.relayAccount.tokenId;
        const enabled = tokenIds.includes(id) && !unavailable.has(id);
        return { ...provider, relayAccount: { ...provider.relayAccount, selected: tokenIds.includes(id), enabled,
            disabledReason: enabled ? '' : unavailable.get(id) || '已取消绑定' } };
    });
    for (const kind of ['image', 'video', 'text']) {
        const selected = next.globalConfig[`${kind}ProviderId`];
        const affected = next.providers.some(provider => scope(provider)
            && (mode === 'selection' || tokenIds.includes(provider.relayAccount.tokenId))
            && (provider.id === selected || String(selected || '').startsWith(`${provider.id}::model:`)));
        if (!affected) continue;
        const allOptions = expandCatalogProviders(catalog, next.providers, { includeHidden: true }).filter(provider => provider.capability === kind);
        const options = expandCatalogProviders(catalog, next.providers).filter(provider => provider.capability === kind);
        if (selected && !allOptions.some(provider => provider.id === selected || provider.sourceProviderId === selected)) {
            next.globalConfig[`${kind}ProviderId`] = options[0]?.sourceProviderId || '';
            if (kind === 'video') next.globalConfig.videoProviderSelection = 'catalog';
        }
    }
    return next;
}
