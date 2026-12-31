import type { AccountTheme, AccountUser } from '../../shared/account';

export type AccountTab =
  | 'Agents'
  | 'Skills'
  | 'General'
  | 'Notifications'
  | 'Models'
  | 'Free LLM API'
  | 'Voice & audio'
  | 'Memory'
  | 'Rules'
  | 'Computer use'
  | 'Connections'
  | 'Privacy & data'
  | 'About';
export interface AccountControls {
  user: AccountUser;
  theme: AccountTheme;
  usageData: boolean;
  traces?: boolean;
  saving: boolean;
  onSettings(tab: AccountTab, trigger?: HTMLElement): void;
  onTheme(theme: AccountTheme): Promise<void>;
  onUsageData(usageData: boolean): Promise<void>;
  onTraces(traces: boolean): Promise<void>;
}
