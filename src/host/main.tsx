import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../frame/tokens.css';
import { Shell } from '../frame/shell';
import { startWeb, WebApp } from '../web/main';
import '../frame/shell.css';

/* The composition root. It is the only file that knows both browser layers, and
   neither of them knows it exists. What it decides is one thing: which layer draws
   inside which. Today that is the frame's shell with the app as it stands in its
   page region, so the two marks and the two composers are the honest picture of
   where the interface is rather than a claim that it has moved. Composition only:
   the moment this needs state, a helper, or a second file, the seam has become a
   layer and that is a decision, not an edit. */
startWeb();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Shell>{() => <WebApp />}</Shell>
  </StrictMode>,
);
