const rawEdition = typeof process !== 'undefined' && process?.env?.CORVAS_EDITION
    ? String(process.env.CORVAS_EDITION).trim().toLowerCase()
    : 'enterprise';

const EDITION = rawEdition === 'personal' ? 'personal' : 'enterprise';
const IS_ENTERPRISE_EDITION = EDITION === 'enterprise';

const ENTERPRISE_ORIGIN = 'https://vids.ravenhash.org';
const PERSONAL_ORIGIN = 'https://ai.ravenhash.org';

const ENTERPRISE_CONFIG_URL = 'https://vids.ravenhash.org/config';
const PERSONAL_CONFIG_URL = 'https://artconfig.ravenhash.org/config';
const DEFAULT_CONFIG_URL = IS_ENTERPRISE_EDITION ? ENTERPRISE_CONFIG_URL : PERSONAL_CONFIG_URL;

const ENTERPRISE_ERROR_REPORT_URL = 'https://vids.ravenhash.org/canvas-config/error-reports';
const PERSONAL_ERROR_REPORT_URL = 'https://artconfig.ravenhash.org/error-reports';
const DEFAULT_ERROR_REPORT_URL = IS_ENTERPRISE_EDITION ? ENTERPRISE_ERROR_REPORT_URL : PERSONAL_ERROR_REPORT_URL;

const ENTERPRISE_UPDATE_ORIGINS = Object.freeze(['https://vids.ravenhash.org']);
const PERSONAL_UPDATE_ORIGINS = Object.freeze(['https://ai.ravenhash.org']);
const DEFAULT_UPDATE_ORIGINS = IS_ENTERPRISE_EDITION ? ENTERPRISE_UPDATE_ORIGINS : PERSONAL_UPDATE_ORIGINS;

const PRIMARY_SITE_ID = IS_ENTERPRISE_EDITION ? 'vids' : 'ai';

module.exports = Object.freeze({
    EDITION,
    IS_ENTERPRISE_EDITION,
    ENTERPRISE_ORIGIN,
    PERSONAL_ORIGIN,
    ENTERPRISE_CONFIG_URL,
    PERSONAL_CONFIG_URL,
    DEFAULT_CONFIG_URL,
    ENTERPRISE_ERROR_REPORT_URL,
    PERSONAL_ERROR_REPORT_URL,
    DEFAULT_ERROR_REPORT_URL,
    ENTERPRISE_UPDATE_ORIGINS,
    PERSONAL_UPDATE_ORIGINS,
    DEFAULT_UPDATE_ORIGINS,
    PRIMARY_SITE_ID
});
