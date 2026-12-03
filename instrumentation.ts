export async function register() {
  if (process.env.VITEST) {
    return;
  }
  // Skip strict server validation during `next build` when CI compiles routes without runtime secrets.
  if (process.env.NEXT_PHASE === 'phase-production-build') {
    return;
  }
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { validateServerEnv } = await import('@/lib/env');
    validateServerEnv();
  }
}
