/**
 * Which Rent Manager database the portal is pointed at, in words for a badge: "Live data",
 * "Test data", or "Database not named" when RM_ENVIRONMENT is unset (the raw setting read
 * "unlabelled"). Display only; the setting itself comes from lib/rm-client.
 */
export function rmEnvironmentWord(env: string): string {
  if (env === 'live') return 'Live data';
  if (env === 'unlabelled' || !env) return 'Database not named';
  return `${env[0].toUpperCase()}${env.slice(1)} data`;
}
