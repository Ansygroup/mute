import type { Connection } from './contracts.ts';

export const onboardingSteps = ['welcome', 'brain', 'task', 'notifications', 'privacy'] as const;
export const onboardingVersion = 6;
export type OnboardingStep = (typeof onboardingSteps)[number];

export const profileScopes = [
  { id: 'work', label: 'Mostly work' },
  { id: 'personal', label: 'Mostly personal life' },
  { id: 'both', label: 'Both' },
] as const;
export const profileRoles = [
  { id: 'owner', label: 'I run my own business' },
  { id: 'freelance', label: 'Freelance or consulting' },
  { id: 'agency', label: 'Agency' },
  { id: 'engineering', label: 'Engineering' },
  { id: 'product', label: 'Product or design' },
  { id: 'gtm', label: 'Sales, marketing or ops' },
  { id: 'manager', label: 'Manager or executive' },
  { id: 'student', label: 'Student', personal: true },
  { id: 'not_working', label: 'Not working right now', personal: true },
] as const;
export const profileWhoFor = [
  { id: 'me', label: 'For me' },
  { id: 'clients', label: 'For my clients' },
  { id: 'both', label: 'Both' },
] as const;
export const profileCompanySizes = [
  { id: 'solo', label: 'Just me' },
  { id: '2_10', label: '2–10' },
  { id: '11_100', label: '11–100' },
  { id: '101_1000', label: '101–1,000' },
  { id: '1000_plus', label: 'More than 1,000' },
] as const;
export const profileJobs = [
  { id: 'email', label: 'Stay on top of email and Slack' },
  { id: 'calendar', label: 'Manage my calendar' },
  { id: 'meetings', label: 'Prep my meetings and day' },
  { id: 'errands', label: 'Handle bookings and errands online' },
  { id: 'research', label: 'Research things for me' },
  { id: 'routines', label: 'Take care of recurring tasks' },
] as const;
export const profileTextChars = 200;
export type ProfileScope = (typeof profileScopes)[number]['id'];
export type ProfileRole = (typeof profileRoles)[number]['id'];
export type ProfileWhoFor = (typeof profileWhoFor)[number]['id'];
export type ProfileCompanySize = (typeof profileCompanySizes)[number]['id'];
export type ProfileJob = (typeof profileJobs)[number]['id'];
export const profileBusinessRoles: readonly ProfileRole[] = ['owner', 'freelance', 'agency'];
export type OnboardingProfile = {
  scope?: ProfileScope;
  roles: ProfileRole[];
  roleText?: string;
  whoFor?: ProfileWhoFor;
  companySize?: ProfileCompanySize;
  jobs: ProfileJob[];
  jobsText?: string;
};
export function profileAsksWhoFor(
  scope: ProfileScope | 'skipped' | undefined,
  roles: readonly string[],
) {
  return scope !== 'personal' && profileBusinessRoles.some((role) => roles.includes(role));
}
// Empty until this project has a community and legal pages of its own.
// Each link renders only when its value is set.
export const communityLinks = {
  discord: '',
  forum: '',
} as const;
export const legalLinks = {
  terms: '',
  privacy: '',
} as const;
export const updatesEmailConsent = {
  version: 3,
  text: 'I agree that my email is sent to the analytics service and updates endpoint this deployment is configured with, so its operator can email me updates.',
  privacyUrl: '',
} as const;
// Transitional dual-write/dual-read for the stored updates-email consent keys.
// Person profiles written before the rename carry only the legacy prefix, and
// downstream readers (analytics segments, the Customer.io workflow) may still
// key on it, so every new write sets both spellings with identical values and
// every read accepts either. Drop the legacy prefix only after those readers
// are confirmed on the new keys; until then an opt-out recorded under either
// spelling must read as an opt-out, never as unset.
const updatesEmailConsentBases = [
  'mute_updates_email_consent',
  'nod_updates_email_consent',
] as const;
const updatesEmailConsentSuffixes = ['', '_at', '_version', '_text', '_privacy_url'] as const;
export function updatesEmailConsentProperties(
  consentAt: string,
): Record<string, string | number | boolean> {
  const values: Record<(typeof updatesEmailConsentSuffixes)[number], string | number | boolean> = {
    '': true,
    _at: consentAt,
    _version: updatesEmailConsent.version,
    _text: updatesEmailConsent.text,
    _privacy_url: updatesEmailConsent.privacyUrl,
  };
  return Object.fromEntries(
    updatesEmailConsentBases.flatMap((base) =>
      updatesEmailConsentSuffixes.map((suffix) => [`${base}${suffix}`, values[suffix]]),
    ),
  );
}
export type UpdatesEmailConsentRecord =
  | {
      consented: true;
      at?: string;
      version?: string | number;
      text?: string;
      privacyUrl?: string;
    }
  | { consented: false };
export function readUpdatesEmailConsent(
  properties: Record<string, unknown> | undefined,
): UpdatesEmailConsentRecord | undefined {
  if (!properties) return undefined;
  const flags = updatesEmailConsentBases.map((base) => properties[base]);
  // An explicit opt-out under either spelling wins over a stale consent twin:
  // someone who opted out is never read as consented or asked again.
  if (flags.some((flag) => flag === false || flag === 'false')) return { consented: false };
  if (!flags.some((flag) => flag === true || flag === 'true')) return undefined;
  const pick = (suffix: (typeof updatesEmailConsentSuffixes)[number]) => {
    for (const base of updatesEmailConsentBases) {
      const value = properties[`${base}${suffix}`];
      if (typeof value === 'string' || typeof value === 'number') return value;
    }
    return undefined;
  };
  const at = pick('_at');
  const text = pick('_text');
  const privacyUrl = pick('_privacy_url');
  return {
    consented: true,
    ...(typeof at === 'string' ? { at } : {}),
    ...(pick('_version') !== undefined ? { version: pick('_version') } : {}),
    ...(typeof text === 'string' ? { text } : {}),
    ...(typeof privacyUrl === 'string' ? { privacyUrl } : {}),
  };
}
export function connectedGmail(connection: Connection) {
  return (
    connection.slug === 'gmail' &&
    connection.status === 'connected' &&
    Boolean(connection.connectionId && connection.accountId) &&
    !connection.disconnectPending
  );
}
export function reconnectable(connection: Connection) {
  return (
    Boolean(connection.connectionId && connection.accountId) &&
    !connection.disconnectPending &&
    Boolean(connection.canReconnect) &&
    (connection.status === 'disconnected' || Boolean(connection.reconnectRequired))
  );
}
export type SuggestedTask = {
  id: string;
  title: string;
  source: string;
  kind?: 'now' | 'ongoing';
  origin?: 'learned' | 'common' | 'fixed';
};
export type TaskSuggestions = {
  intro: string;
  tasks: SuggestedTask[];
  apps?: string[];
};
