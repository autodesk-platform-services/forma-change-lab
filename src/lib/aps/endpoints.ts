/**
 * APS OAuth endpoints.
 *
 * Kept in their own module, free of any Next.js import, so code that only needs
 * a URL (tests, the two-legged helper) doesn't pull in the session machinery.
 */

export const APS_BASE = "https://developer.api.autodesk.com";
export const AUTHORIZE_URL = `${APS_BASE}/authentication/v2/authorize`;
export const TOKEN_URL = `${APS_BASE}/authentication/v2/token`;
export const USERINFO_URL = "https://api.userprofile.autodesk.com/userinfo";
export const HUBS_URL = `${APS_BASE}/project/v1/hubs`;
