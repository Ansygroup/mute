import { Memory, type MemoryNavigationState } from '../pages/memory';

/**
 * Skills, moved out of Memory into their own section.
 *
 * The list, the editor, the history and the restore are the ones Memory already ships; this page
 * shows the one stage instead of copying that code. Memory keeps notes and no longer shows a
 * Skills tab, so there is one door to a skill rather than two.
 */
export function SkillsSettings({
  onDone,
  onOpenSource,
  onViewChange,
  initialView,
}: {
  onDone(): void;
  onOpenSource?(messageId: string, view: MemoryNavigationState): void;
  onViewChange?(view: MemoryNavigationState): void;
  initialView?: MemoryNavigationState;
}) {
  return (
    <Memory
      onDone={onDone}
      onOpenSource={onOpenSource}
      onViewChange={onViewChange}
      stages={['skills']}
      initialView={{
        stage: 'skills',
        query: initialView?.query ?? '',
        selection: initialView?.selection ?? null,
        detailsOpen: initialView?.detailsOpen ?? false,
      }}
    />
  );
}
