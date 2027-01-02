import { Suspense, lazy } from 'react';
import type { Task } from '../../shared/contracts';
import { useBrowserState } from '../hooks/use-browser-state';
import { usePageData } from '../hooks/use-page-data';
import { MuteBack } from './mute-icons';
import { defaultHue, hueFor, hueVars, rankTasks } from './task-hue';

/* The screen is loaded when the panel opens, not when the chat page mounts. It
   carries the live frame and its own stylesheet, and the chat page has no use for
   either until the owner asks for the browser: importing it eagerly put the whole
   browser surface in the chat page's module graph, which is weight the first
   screen does not need and one more thing that has to load before typing works. */
const BrowserScreen = lazy(async () => {
  const module = await import('../components/browser-screen');
  return { default: module.BrowserScreen };
});

/* The browser, as he drew it: the creature on a light plate with the task card under it, the page
   Mute is working on in the middle inside its green smoky frame, and the other open pages beside it.
   This is the app's own live browser - the same /api/browser session and the same frames the agent's
   tab produces - not a picture of one. */

type OpenPage = { tabId: string; url: string; active: boolean; preview?: string };

/* The end of an address says which page it is, so a long one loses its middle,
   never its tail: skyline.com/fl…/page-2, not skyline.com/flights/p… */
function shortAddress(url: string) {
  const full = addressOf(url);
  if (full.length <= 20) return full;
  return `${full.slice(0, 10)}…${full.slice(-9)}`;
}

function addressOf(url: string) {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    return `${parsed.host}${path}`;
  } catch {
    return url;
  }
}

function TaskCard({ task }: { task?: Task }) {
  const steps = task?.steps ?? [];
  const at = typeof task?.stepIndex === 'number' ? task.stepIndex : 0;
  return (
    <div className="mute-browser-card">
      <p className="mute-browser-card-title">
        {task?.status === 'needs_you' ? 'Waiting for you' : (task?.title ?? 'Working')}
      </p>
      <p className="mute-browser-card-note">
        {steps.length > 0
          ? `Paused at step ${Math.min(at + 1, steps.length)} of ${steps.length}`
          : 'No steps yet'}
      </p>
      {steps.length > 0 && (
        <ol className="mute-browser-steps">
          {steps.map((step, index) => (
            <li key={step} data-state={index < at ? 'done' : index === at ? 'current' : 'next'}>
              <span className="mute-browser-step-mark" aria-hidden="true">
                {index < at && (
                  <svg viewBox="0 0 12 12" width="9" height="9" aria-hidden="true">
                    <path
                      d="M2.4 6.3 4.7 8.6 9.6 3.6"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
              </span>
              {step}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Pages({ pages, working }: { pages: OpenPage[]; working?: OpenPage }) {
  /* Every open page keeps a tile, the one in the window included: the header counts
     the pages Mute has open, so the box has to hold that many. The working page's
     tile says where it is instead of sitting outside the count. */
  return (
    <aside className="mute-browser-pages" aria-label="Open pages">
      <div className="mute-browser-pages-head">
        <span>Pages Mute has open</span>
        <span className="mute-browser-pages-count">{pages.length} open</span>
      </div>
      {pages.length === 0 ? (
        <p className="mute-browser-pages-empty">No pages open yet.</p>
      ) : (
        <div className="mute-browser-pages-grid">
          {pages.map((page, index) => (
            <div
              className="mute-browser-page"
              key={page.tabId}
              data-live={page.active ? 'true' : 'false'}
              data-preview={page.preview ? 'true' : 'false'}
              data-working={page === working ? 'true' : 'false'}
            >
              {page.preview && (
                <img
                  className="mute-browser-page-shot"
                  src={page.preview}
                  alt=""
                  draggable={false}
                />
              )}
              <span className="mute-browser-page-badge">{index + 1}</span>
              <span className="mute-browser-page-head">
                {shortAddress(page.url) || 'Untitled page'}
              </span>
              {page === working && <span className="mute-browser-page-live">in the window</span>}
            </div>
          ))}
        </div>
      )}
    </aside>
  );
}

export function BrowserPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data, error, browserStopped } = useBrowserState();
  const { data: taskData } = usePageData<Task[]>('/api/tasks');
  const { data: pageData } = usePageData<{ pages: OpenPage[] }>('/api/browser/pages');
  const tasks = Array.isArray(taskData) ? taskData : [];
  /* The task that needs him most carries the hue the window takes; the others keep
     theirs, walking to the next hue so two open tasks never share one. */
  const ranked = rankTasks(tasks);
  const task = ranked[0];
  const hue = task ? hueFor(task.id, []) : defaultHue;
  const pages = pageData?.pages ?? [];
  const working = pages.find((page) => page.active);

  if (!open) return null;

  return (
    <div
      className="mute-browser"
      role="dialog"
      aria-modal="true"
      aria-label="Browser"
      style={hueVars(hue)}
    >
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
        <div className="mute-browser-rail">
          <div className="mute-browser-plate">
            <img src="/mute/plush.png" alt="" />
          </div>
          <TaskCard task={task} />
        </div>
        <div className="mute-browser-window">
          <div className="mute-browser-frame">
            <div className="mute-browser-chrome">
              <button type="button" className="mute-browser-chat" onClick={onClose}>
                <MuteBack size={14} />
                Chat
              </button>
              <span className="mute-browser-address">
                {working ? addressOf(working.url) : 'No page open'}
              </span>
              {working && (
                <span className="mute-browser-count">
                  page {pages.indexOf(working) + 1} of {pages.length}
                </span>
              )}
            </div>
            {error && <p className="mute-browser-note">{error}</p>}
            <Suspense fallback={null}>
              <BrowserScreen data={data} onStopped={browserStopped} />
            </Suspense>
            <div className="mute-browser-controls">
              <span className="mute-browser-controls-dot" aria-hidden="true" />
              You have the controls
              <button type="button" className="mute-browser-handback" onClick={onClose}>
                Hand back to Mute
              </button>
            </div>
          </div>
        </div>
        <Pages pages={pages} working={working} />
      </div>
    </div>
  );
}
