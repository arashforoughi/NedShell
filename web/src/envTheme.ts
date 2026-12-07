import type { EnvironmentTag, Session } from './types';

export type ResolvedEnv = 'prod' | 'staging' | 'dev' | 'infra';

export interface EnvThemeMeta {
  key: ResolvedEnv;
  shortLabel: string;
  label: string;
  dotClass: string;
  badgeClass: string;
  tabTopBorderClass: string;
  terminalTopBarClass: string;
}

export const ENV_THEMES: Record<ResolvedEnv, EnvThemeMeta> = {
  prod: {
    key: 'prod',
    shortLabel: 'PROD',
    label: 'Production',
    dotClass: 'bg-rose-500',
    badgeClass: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
    tabTopBorderClass: 'border-t-2 border-t-rose-500',
    terminalTopBarClass: 'bg-rose-500/80',
  },
  staging: {
    key: 'staging',
    shortLabel: 'STG',
    label: 'Staging',
    dotClass: 'bg-amber-400',
    badgeClass: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
    tabTopBorderClass: 'border-t-2 border-t-amber-400',
    terminalTopBarClass: 'bg-amber-400/80',
  },
  dev: {
    key: 'dev',
    shortLabel: 'DEV',
    label: 'Development',
    dotClass: 'bg-emerald-400',
    badgeClass: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    tabTopBorderClass: 'border-t-2 border-t-emerald-400',
    terminalTopBarClass: 'bg-emerald-400/80',
  },
  infra: {
    key: 'infra',
    shortLabel: 'INFRA',
    label: 'Infrastructure',
    dotClass: 'bg-cyan-400',
    badgeClass: 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300',
    tabTopBorderClass: 'border-t-2 border-t-cyan-400',
    terminalTopBarClass: 'bg-cyan-400/80',
  },
};

export function resolveEnvironment(
  session: Pick<Session, 'environment' | 'folder_id' | 'name'>
): EnvThemeMeta | null {
  const explicit = (session.environment || '').toLowerCase() as EnvironmentTag;
  if (explicit && explicit in ENV_THEMES) {
    return ENV_THEMES[explicit as ResolvedEnv];
  }

  const hay = `${session.folder_id || ''} ${session.name || ''}`.toLowerCase();
  if (/\b(prod|production|prd)\b/.test(hay)) return ENV_THEMES.prod;
  if (/\b(stag|staging|stg|preprod|uat)\b/.test(hay)) return ENV_THEMES.staging;
  if (/\b(dev|development|local|sandbox)\b/.test(hay)) return ENV_THEMES.dev;
  if (/\b(infra|bastion|jump|core|mgmt|ops)\b/.test(hay)) return ENV_THEMES.infra;

  return null;
}
