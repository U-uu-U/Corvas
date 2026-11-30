// Older clients validate relay host enums strictly. Negotiate new metadata without
// changing the catalog revision or breaking their model and parameter updates.
export function projectCatalogForClient(config, capabilities = '') {
    if (capabilities.split(',').includes('relay-ai')) return config;
    return { ...config,
        ...(config.catalogMode === 'remote' && config.catalogScope ? { catalogScope: { ...config.catalogScope,
            hosts: [...new Set([...config.catalogScope.hosts, 'cart.ravenhash.org'])] } } : {}),
        models: config.models.map(entry => {
        const result = { ...entry };
        for (const field of ['salePrices', 'generationHealth', 'generationHealthTimings']) {
            if (!Array.isArray(result[field])) continue;
            result[field] = result[field].filter(item => item.host !== 'ai.ravenhash.org');
            if (!result[field].length) delete result[field];
        }
        return result;
    }) };
}
