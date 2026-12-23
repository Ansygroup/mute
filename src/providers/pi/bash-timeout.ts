// Ordinary bash commands stop after 10 minutes. A longer run needs an explicit timeout from the model.
export const defaultBashTimeoutSeconds = 600;
export const longestBashTimeoutSeconds = 3540;

export function bashDefaultTimeout(env: Record<string, string | undefined> = process.env) {
  const value = env.MUTE_BASH_DEFAULT_TIMEOUT_SEC;
  if (value === undefined || value.trim() === '') return defaultBashTimeoutSeconds;
  const seconds = Number(value);
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > longestBashTimeoutSeconds)
    throw new Error(
      `MUTE_BASH_DEFAULT_TIMEOUT_SEC must be a whole number from 1 to ${longestBashTimeoutSeconds}.`,
    );
  return seconds;
}
