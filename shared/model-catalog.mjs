import { inferProviderCapability, normalizeProviderCapability } from '../src/provider-capabilities.js';
import relaySites from './relay-sites.cjs';

export const isRetiredProvider = provider => relaySites.isRetiredRelay(provider?.endpoint);

const MODEL_KINDS = new Set(['image', 'video', 'text']);

export function isRemoteCatalog(config) {
    return config?.catalogMode === 'remote';
}

export function providerAllowsModel(provider, model) {
    if (provider?.relayAccount?.enabled === false) return false;
    const available = provider?.modelAvailability?.models;
    return !Array.isArray(available) || available.includes(model);
}

function endpointHostname(endpoint) {
    if (typeof endpoint !== 'string' || !endpoint.trim()) return '';
    try {
        const url = new URL(endpoint);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
        return url.hostname.toLowerCase();
    } catch (_) {
        return '';
    }
}

function catalogHostname(value) {
    if (typeof value !== 'string') return '';
    const hostname = value.trim().toLowerCase();
    if (!hostname || /[\s*/?#@]/.test(hostname)) return '';
    try {
        const url = new URL(`https://${hostname}`);
        return url.hostname === hostname && url.host === hostname ? hostname : '';
    } catch (_) {
        return '';
    }
}

function catalogModel(entry) {
    return typeof entry?.catalog?.model === 'string' ? entry.catalog.model.trim() : '';
}

function matchesAccount(entry, provider, hostname) {
    return Boolean(catalogModel(entry)) && MODEL_KINDS.has(entry.kind) && Boolean(entry.id)
        && (!provider.capability || provider.capability === entry.kind)
        && (!provider.kind || provider.kind === entry.kind)
        && Array.isArray(entry.catalog.hosts)
        && entry.catalog.hosts.some(host => catalogHostname(host) === hostname);
}

function entryPriority(entry) {
    return Number.isFinite(entry.priority) ? entry.priority : 0;
}

function accountKind(config, provider, hostname) {
    const explicit = normalizeProviderCapability(provider.kind || provider.capability);
    if (explicit) return explicit;
    const model = String(provider.model || '').trim();
    const matches = (Array.isArray(config.models) ? config.models : [])
        .filter(entry => matchesAccount(entry, provider, hostname) && catalogModel(entry) === model)
        .sort((left, right) => entryPriority(right) - entryPriority(left));
    return matches[0]?.kind || inferProviderCapability({ model: provider.model });
}

export function isCatalogManaged(config, provider) {
    if (provider?.modelCatalog === 'remote') return true;
    if (!isRemoteCatalog(config)) return false;
    if (!Object.hasOwn(config, 'catalogScopes') && !Object.hasOwn(config, 'catalogScope')) return true;
    if (!provider) return false;
    const hostname = endpointHostname(provider.endpoint);
    const scopes = Object.hasOwn(config, 'catalogScopes') ? config.catalogScopes : [config.catalogScope];
    if (!hostname || !Array.isArray(scopes)) return false;
    const kind = accountKind(config, provider, hostname);
    return scopes.some(scope => Array.isArray(scope?.hosts)
        && scope.hosts.some(host => catalogHostname(host) === hostname)
        && Array.isArray(scope.kinds) && scope.kinds.includes(kind));
}

export function getCatalogProviderEntries(config, provider, { includeHidden = false } = {}) {
    if (!isRemoteCatalog(config) || !provider || isRetiredProvider(provider)) return [];
    const hostname = endpointHostname(provider.endpoint);
    if (!hostname) return [];
    const selected = new Map();
    for (const entry of Array.isArray(config.models) ? config.models : []) {
        if (!matchesAccount(entry, provider, hostname)) continue;
        const model = catalogModel(entry);
        const previous = selected.get(model);
        if (!previous || entryPriority(entry) > entryPriority(previous)) selected.set(model, entry);
    }
    // Select the winning entry before filtering so disabled routes cannot revive lower-priority entries.
    return [...selected.values()].filter(entry => includeHidden
        || (entry.catalog.enabled !== false && entry.presentation?.visible !== false));
}

export function catalogProviderKinds(config, endpoint) {
    if (!isRemoteCatalog(config)) return [];
    const hostname = endpointHostname(endpoint);
    if (!hostname) return [];
    return [...new Set((Array.isArray(config.models) ? config.models : [])
        .filter(entry => matchesAccount(entry, {}, hostname))
        .map(entry => entry.kind))];
}

export function findCatalogEntry(config, provider) {
    if (!isRemoteCatalog(config) || !isCatalogManaged(config, provider) || !provider) return null;
    const hostname = endpointHostname(provider.endpoint);
    const model = typeof provider.model === 'string' ? provider.model.trim() : '';
    if (!hostname || !model) return null;
    let selected = null;
    for (const entry of Array.isArray(config.models) ? config.models : []) {
        if (!matchesAccount(entry, provider, hostname) || catalogModel(entry) !== model) continue;
        if (entry.id === provider.catalogEntryId) return entry;
        if (!selected || entryPriority(entry) > entryPriority(selected)) selected = entry;
    }
    return selected;
}

function expandLegacyProviders(providers) {
    return providers.flatMap(provider => {
        const source = Array.isArray(provider?.models) ? provider.models : [provider?.model];
        const models = [...new Set(source.map(model => String(model || '').trim()).filter(Boolean))];
        return models.map((model, index) => ({
            ...provider,
            id: index === 0 ? provider.id : `${provider.id}::model:${encodeURIComponent(model)}`,
            sourceProviderId: provider.id,
            model
        }));
    });
}

export function expandCatalogProviders(config, providers, { includeHidden = false } = {}) {
    const accounts = Array.isArray(providers) ? providers : [];

    return accounts.flatMap(provider => {
        if (!provider || !provider.id || isRetiredProvider(provider) || provider.relayAccount?.enabled === false) return [];
        if (!isCatalogManaged(config, provider)) return expandLegacyProviders([provider])
            .filter(option => providerAllowsModel(provider, option.model));
        if (!isRemoteCatalog(config)) return [];
        const hostname = endpointHostname(provider.endpoint);
        if (!hostname) return [];
        const kind = config.catalogScope || config.catalogScopes ? accountKind(config, provider, hostname) : null;
        const entries = getCatalogProviderEntries(config, kind ? { ...provider, kind } : provider, { includeHidden });
        return entries.filter(entry => providerAllowsModel(provider, catalogModel(entry))).map(entry => {
            const model = catalogModel(entry);
            return {
                ...provider,
                id: `${provider.id}::model:${encodeURIComponent(model)}`,
                sourceProviderId: provider.sourceProviderId || provider.id,
                model,
                capability: provider.capability || entry.kind,
                catalogEntryId: entry.id
            };
        });
    });
}

export function resolveCatalogDefaultProvider(config, accounts, kind, preferredId = '') {
    const available = expandCatalogProviders(config, accounts)
        .filter(provider => inferProviderCapability(provider) === kind);
    const preferredAccount = (accounts || []).find(account => account.id === preferredId
        || String(preferredId).startsWith(`${account.id}::model:`));
    const defaultId = config?.defaultModels?.[kind];
    const defaults = typeof defaultId === 'string'
        ? available.filter(provider => provider.catalogEntryId === defaultId) : [];
    return defaults.find(provider => provider.sourceProviderId === preferredAccount?.id) || defaults[0]
        || available.find(provider => provider.id === preferredId)
        || available.find(provider => provider.sourceProviderId === preferredAccount?.id && provider.model === preferredAccount.model)
        || available[0] || null;
}
