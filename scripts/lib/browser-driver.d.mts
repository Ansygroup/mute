// The driver is a script, so the one function the tests import is declared here rather than the
// whole module being checked as JavaScript.
export declare function removeProfile(
  profile: string,
  options?: { attempts?: number; waitMs?: number; remove?: (target: string) => void },
): number;
