import { Suspense, lazy } from 'react';
import type { Task } from '../../shared/contracts';
import { useBrowserState } from '../hooks/use-browser-state';
import { usePageData } from '../hooks/use-page-data';
import { MuteBack } from './mute-icons';

/* The screen is loaded when the panel opens, not when the chat page mounts. It
   carries the live frame and its own stylesheet, and the chat page has no use for
   either until the owner asks for the browser: importing it eagerly put the whole
   browser surface in the chat page's module graph, which is weight the first
   screen does not need and one more thing that has to load before typing works. */
const BrowserScreen = lazy(async () => {
  const module = await import('../components/browser-screen');
  return { default: module.BrowserScreen };
});

/* The browser, as his screen draws it: the task on the left with the creature above it, the page
   Mute is working on in the middle inside a glass frame with the controls bar along its foot, and
   the open pages beside it. This is the app's own live browser - the same /api/browser session and
   the same frames the agent's tab produces - not a picture of one. */

function TaskRail({ task }: { task?: Task }) {
  const steps = task?.steps ?? [];
  const at = typeof task?.stepIndex === 'number' ? task.stepIndex : 0;
  return (
    <aside className="mute-browser-rail" aria-label="What Mute is doing">
      <div className="mute-browser-creature">
        <img src="/mute/plush.png" alt="" />
      </div>
      <div className="mute-browser-card">
        <p className="mute-browser-card-title">
          {task?.status === 'needs_you' ? 'Waiting for you' : (task?.title ?? 'Working')}
        </p>
        {steps.length > 0 && (
          <p className="mute-browser-card-note">
            Paused at step {Math.min(at + 1, steps.length)} of {steps.length}
          </p>
        )}
        {steps.length > 0 && (
          <ol className="mute-browser-steps">
            {steps.map((step, index) => (
              <li
                key={step}
                data-state={index < at ? 'done' : index === at ? 'current' : 'next'}
              >
                <span className="mute-browser-step-mark" aria-hidden="true" />
                {step}
              </li>
            ))}
          </ol>
        )}
      </div>
    </aside>
  );
}

export function BrowserPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data, error, browserStopped } = useBrowserState();
  const { data: taskData } = usePageData<Task[]>('/api/tasks');
  const tasks = Array.isArray(taskData) ? taskData : [];
  const task = tasks.find((item) => item.status === 'needs_you') ?? tasks[0];

  if (!open) return null;

  return (
    <div className="mute-browser" role="dialog" aria-modal="true" aria-label="Browser">
      <div className="mute-menu-head">
        <button
          type="button"
          className="mute-head-control"
          aria-label="Close browser"
          onClick={onClose}
        >
          <MuteBack size={20} />
        </button>
        <h2 className="mute-menu-title">Browser</h2>
        <span className="mute-head-spacer" aria-hidden="true" />
      </div>
      <div className="mute-browser-body">
        <TaskRail task={task} />
        <div className="mute-browser-window">
          <div className="mute-browser-frame">
            {error && <p className="mute-browser-note">{error}</p>}
            <Suspense fallback={null}>
              <BrowserScreen data={data} onStopped={browserStopped} />
            </Suspense>
            <div className="mute-browser-controls">
              <span className="mute-browser-controls-dot" aria-hidden="true" />
              You have the controls
              <button
                type="button"
                className="mute-browser-handback"
                onClick={onClose}
              >
                Hand back to Mute
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
