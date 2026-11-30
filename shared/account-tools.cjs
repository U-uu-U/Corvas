const object = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const accountId = { type: 'string', minLength: 1, maxLength: 200 };
const kind = { type: 'string', enum: ['image', 'video', 'text'] };
const baseRevision = { type: 'integer', minimum: 0 };

const ACCOUNT_TOOLS_VERSION = 1;
const ACCOUNT_TOOL_DEFINITIONS = Object.freeze([
    {
        name: 'flow_canvas.account.list',
        description: 'Read saved model accounts, verified model permissions and current defaults. Credentials are never returned; unverified accounts have no selectable models. Does not query a provider or generate media.',
        annotations: { readOnlyHint: true },
        inputSchema: object({ kind })
    },
    {
        name: 'flow_canvas.account.verify',
        description: 'Refresh model permissions for one existing account using its saved Key and original endpoint. Requires the account configuration revision from account.list. Does not create credentials, change endpoints, or submit generation.',
        inputSchema: object({ accountId, baseRevision }, ['accountId', 'baseRevision'])
    },
    {
        name: 'flow_canvas.account.select',
        description: 'Select one saved account and a verified, currently available model as the default for its capability. Requires the account configuration revision from account.list. Existing node bindings, task history and running generation are unchanged.',
        inputSchema: object({ accountId, model: { type: 'string', minLength: 1, maxLength: 200, pattern: '^\\S+$' }, kind, baseRevision },
            ['accountId', 'model', 'kind', 'baseRevision'])
    }
]);

module.exports = { ACCOUNT_TOOL_DEFINITIONS, ACCOUNT_TOOLS_VERSION };
