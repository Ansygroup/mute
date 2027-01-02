/*
 * A held view belongs to an owner, and an account that has not loaded has no owner.
 *
 * The page keeps one navigation view per panel, and it compares the view's owner with the signed-in
 * account before showing it. `account.user.id` was read directly, so a render that happened before
 * the account arrived threw on `user` - and a page that throws is the defect the boundary above it
 * now draws instead of swallowing. A guard with no test is the next instrument that cannot see what
 * it checks, so this lives where a test can call it.
 */
export type HeldView<T> = { ownerId: string; view: T } | undefined;

export function heldViewOf<T>(
  held: HeldView<T>,
  account: { user?: { id?: string } | null } | null | undefined,
): T | undefined {
  const owner = account?.user?.id;
  if (!owner) return undefined;
  return held?.ownerId === owner ? held.view : undefined;
}
