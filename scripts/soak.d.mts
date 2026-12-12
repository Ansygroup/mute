// The helpers the soak test reads out of the script. The script itself runs under plain node in the
// Workflow, so it stays JavaScript; this file is only what the type checker needs to see.
export const threadIdFrom: (state: unknown) => string | undefined;
export const plannedExchanges: (minutes: number, everyMs: number) => number;
export const legExitCode: (sent: number, planned: number) => number;
