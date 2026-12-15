/**
 * The portal's own address, for links in an email or a message. Never taken from the request: a
 * scheduler or a person calling a route from another address would otherwise send links there
 * (CLAUDE.md: "Email links are built from portalUrl()"). Shared by every module.
 */
export const portalUrl = (): string => process.env.PORTAL_URL
  ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : 'https://nova-realty-portal.vercel.app');
