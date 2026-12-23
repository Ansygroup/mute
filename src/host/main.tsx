import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../frame/tokens.css';
import { Shell } from '../frame/shell';
import { startWeb, subscribeAppEventsForHost, WebApp } from '../web/main';
import { Talk } from '../frame/pages/talk';
import { LiveMachine } from '../frame/live';
import '../frame/shell.css';

/* The composition root. It is the only file that knows both browser layers, and
   neither of them knows it exists. What it decides is one thing: which layer draws
   inside which. Today that is the frame's shell with the app as it stands in its
   page region, so the two marks and the two composers are the honest picture of
   where the interface is rather than a claim that it has moved. Composition only:
   the moment this needs state, a helper, or a second file, the seam has become a
   layer and that is a decision, not an edit. */
// The mount waits for the same thing the app used to wait for before it drew anything:
// the access claim. Rendering first and letting the claim land underneath put the app's
// own first requests, and the frame's state read and event stream, on the wire before the
// session cookie existed, which is a race main never ran. Everything below starts after it.
void startWeb().then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Shell transport={subscribeAppEventsForHost} live={<LiveMachine />}>
        {(route) => (route.path === '/talk' ? <Talk /> : <WebApp ownChrome={false} />)}
      </Shell>
    </StrictMode>,
  );
});
