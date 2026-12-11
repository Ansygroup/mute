// The driver is a script, so the one function the tests import is declared here.
// Declaring it keeps the whole module from being checked as JavaScript.
export declare function removeProfile(
  profile: string,
  options?: { attempts?: number; waitMs?: number; remove?: (target: string) => void },
): number;
