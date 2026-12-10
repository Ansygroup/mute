import type { Connection } from './contracts.ts';

export const onboardingSteps = [
  'welcome',
  'email',
  'about',
  'brain',
  'notifications',
  'privacy',
  'join',
] as const;
export const onboardingEmailProviders = ['gmail', 'outlook'] as const;
export const onboardingCalendarProviders = ['googlecalendar', 'outlook'] as const;
export const onboardingVersion = 5;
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

/**
 * What the email or calendar step says when the connection service is not set up. The step stays
 * Skippable, so the sentence has to say so instead of reading like an error.
 */
export function connectionsUnavailable(kind: 'email' | 'calendar'): string {
  const label = kind === 'email' ? 'Email' : 'Calendar';
  return `${label} connections aren’t available right now. Linking an app needs a connection service: set NOD_COMPOSIO_PROXY_URL on the server and restart Mute. You can continue without it and connect later in Settings.`;
}
