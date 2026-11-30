import relaySites from '../shared/relay-sites.cjs';
import { expandCatalogProviders, isRetiredProvider } from '../shared/model-catalog.mjs';
import { inferProviderCapability } from './provider-capabilities.js';

export function applyAccountCommand(config, catalog, command) {
    const fail = relaySites.accountError;
    if (!Number.isSafeInteger(command?.baseRevision) || command.baseRevision !== config.revision) throw fail('ACCOUNT_CONFIG_CONFLICT');
    const account = config.providers?.find(provider => provider.id === command.accountId);
    if (!account?.apiKey || isRetiredProvider(account) || account.enabled === false
        || account.relayAccount?.enabled === false || account.relayAccount?.selected === false) throw fail('ACCOUNT_NOT_FOUND');
    const next = { ...config, providers: [...config.providers], globalConfig: { ...config.globalConfig } };
    if (command.action === 'verify') {
        if (!Array.isArray(command.models) || command.models.length > 5000
            || command.models.some(model => typeof model !== 'string' || !model.trim() || model.length > 200)
            || !Number.isFinite(Date.parse(command.checkedAt))) throw fail('ACCOUNT_MODEL_UNAVAILABLE');
        const index = next.providers.indexOf(account);
        next.providers[index] = { ...account, modelAvailability: { models: [...new Set(command.models)], checkedAt: command.checkedAt } };
    } else if (command.action === 'select') {
        if (!['image', 'video', 'text'].includes(command.kind) || inferProviderCapability(account) !== command.kind
            || !account.modelAvailability?.models?.includes(command.model)
            || !Number.isFinite(Date.parse(account.modelAvailability.checkedAt))) throw fail('ACCOUNT_MODEL_UNAVAILABLE');
        const option = expandCatalogProviders(catalog, [account]).find(provider => provider.model === command.model);
        if (!option || option.id !== command.providerId) throw fail('ACCOUNT_MODEL_UNAVAILABLE');
        next.globalConfig[`${command.kind}ProviderId`] = option.id;
        if (command.kind === 'video') next.globalConfig.videoProviderSelection = 'manual';
    } else throw fail('ACCOUNT_MODEL_UNAVAILABLE');
    return next;
}
