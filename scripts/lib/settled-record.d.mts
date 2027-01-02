// The shape of settled-record.mjs: the app's record, read until it stops growing. Keep in step with
// the module - the declarations guard compares them.
export declare function settledRecord(
  path: string,
  options?: {
    read?: (path: string) => Promise<string>;
    sleep?: (ms: number) => Promise<unknown>;
    quietMs?: number;
    deadlineMs?: number;
  },
): Promise<string>;
