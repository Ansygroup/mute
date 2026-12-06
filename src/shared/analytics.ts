import posthogHost from './posthog-host.json' with { type: 'json' };

const key = posthogHost.key.trim();

export const posthogConfig = {
  key,
  host: posthogHost.host,
  schemaVersion: posthogHost.schemaVersion,
  // A build with no key collects nothing: no provider is created and every send is refused.
  configured: key.length > 0,
} as const;

export interface AnalyticsConfiguration {
  enabled: boolean;
  distinctId: string | null;
  environment: 'development' | 'production';
  appVersion?: string;
  surveys?: boolean;
  seenSurveys?: string[];
}
