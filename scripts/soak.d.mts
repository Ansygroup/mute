// The two helpers the soak test reads out of the script. The script itself runs under plain node in
// The workflow, so it stays JavaScript; this file is only what the type checker needs to see.
export const threadIdFrom: (state: unknown) => string | undefined;
export const legExitCode: (sent: number) => number;
