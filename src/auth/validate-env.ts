// These sign every token, so refuse to start with missing, short (which covers
// copied example values) or shared secrets.
export function validateEnv(env: Record<string, unknown>) {
  const names = ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'];
  for (const name of names) {
    if (String(env[name] ?? '').length < 32) {
      throw new Error(`${name} must be at least 32 characters (openssl rand -hex 32)`);
    }
  }
  if (env[names[0]] === env[names[1]]) {
    throw new Error(`${names.join(' and ')} must be different`);
  }
  return env;
}
