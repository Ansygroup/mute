/**
 * Why saving cannot happen, said where the owner can act on it.
 *
 * The memory service reports `canSave` from the model connection it would save through, so this
 * line appears exactly when a note would be refused, and never while the owner's own toggle is
 * simply on.
 */
export const memorySaveNoticeText = 'Notes cannot be saved until you choose a model.';
export const memorySaveNoticeHref = '/settings/models';

export function MemorySaveNotice({ canSave }: { canSave: boolean }) {
  if (canSave) return null;
  return (
    <p className="memory-setting-hint">
      {memorySaveNoticeText} <a href={memorySaveNoticeHref}>Choose a model</a>
    </p>
  );
}
