// The board: direction B (LY1, D235), built on levain DS, fed by `ringmaster board` (core/board/server.mjs), or the
// bundled sample project in the preview build (pnpm build:sample). Condensed; dark by default, as levain DS is. The
// layout itself is ly1/Board.tsx.
import '@fontsource/open-sans/400.css';
import '@fontsource/open-sans/600.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import './styles.css';
import { getTheme, isDarkMode, setTheme, themeManager } from '@levain/tokens';
import { LevainProvider } from '@levain/ui-react';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AddProject } from './add-project/AddProject';
import { Settings } from './settings/Settings';
import { DEMO, useBoard } from './api';
import { useStartup } from './startup/handoff';
import { KeysPage } from './Keys';
import { Ly1Board } from './ly1/Board';
import { isStandalone, PreviewSheet } from './preview';
import { themeIndex, themeName } from './theme';
import { useReloadOnUpdate } from './update';
import { registerWorker } from './notifications';
import { Guard, maybeThrow, PageFallback } from './boundary';
import { installErrorReporting, setReportVersion } from './report';
import { Welcome } from './welcome/Welcome';
import { lockZoom } from './zoomLock';

function App() {
  const board = useBoard();
  const { state, hello, unopened, live, loaded, error } = board;
  const updated = useReloadOnUpdate(loaded, state ? state.version : hello?.version);
  setReportVersion(loaded);
  const [dark, setDark] = useState(isDarkMode());
  // the levain theme: ?theme= wins, then the machine's `boardTheme`, then Cobalt Warm (T201)
  const [theme, setThemeAt] = useState(startTheme);
  // the preview's readout: the theme painted and its page colour
  const [page, setPage] = useState('');
  const painted = (p: Promise<void>) => void p.then(() => setPage(getComputedStyle(document.body).backgroundColor));
  const switchTheme = (i: number) => { if (i === theme) return; setThemeAt(i); painted(themeManager.applyTheme(i)); };
  useEffect(() => { painted(started); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const themed = state ?? hello;
  useEffect(() => { if (!askedTheme && !DEMO && themed) switchTheme(themeIndex(themed.boardTheme)); }, [themed?.boardTheme]); // eslint-disable-line react-hooks/exhaustive-deps
  const onTheme = () => { setTheme(dark ? 'light' : 'dark'); painted(themeManager.applyTheme(theme)); setDark(!dark); };

  // T185: before the first state, index.html's startup page shows (the ring, the word mark, the connecting line); an
  // error is a quiet line under it, and it fades out once the state arrives; or (T955) the welcome, with no projects yet
  const ready = !!state || !!hello;
  useStartup(ready, !ready && error ? 'The board server isn’t answering: ' + error : null);
  // the add screen is one element at one place, so it stays up when the welcome gives way to a board (T959)
  if (!state) return hello ? <><Welcome hello={hello} lost={!!error} unopened={unopened} /><AddProject key="add" /></> : null;
  // ?throw=page: the browser checks' crash above every column's Guard, on the first state (e2e/t185-check.mjs)
  maybeThrow('page');
  // T174: in the Home Screen app, a same-origin link (a preview) opens in a sheet over the board, with a way back
  return <>
    <Ly1Board board={board} state={state} live={live} dark={dark} onTheme={onTheme} updated={updated}
      readout={DEMO ? `Theme ${themeName(theme)} · ${dark ? 'dark' : 'light'} · page ${hex(page)}` : undefined} />
    {!DEMO && <AddProject key="add" />}
    {!DEMO && <Settings project={state.project.name} />}
    <PreviewSheet />
  </>;
}

// the mode: ?mode= wins, else the one saved, else dark (levain's default). Set at once, before the first paint: applyTheme
// (below) also puts <html> in its mode since levain v0.3.3, but only after its async import, and never if that fails (T88)
const asked = new URLSearchParams(location.search).get('mode');
setTheme(asked === 'light' || asked === 'dark' ? asked : getTheme());
// (Cobalt Warm until ?theme= or the state's `boardTheme` names another)
const askedTheme = new URLSearchParams(location.search).get('theme');
const startTheme = themeIndex(askedTheme);
const started = themeManager.applyTheme(startTheme);
/** rgb(5, 12, 31) → #050c1f */
const hex = (rgb: string) => { const n = rgb.match(/\d+/g)?.slice(0, 3).map(Number); return n ? '#' + n.map(x => x.toString(16).padStart(2, '0')).join('') : ''; };
// the service worker that shows the phone's notifications and opens the board at an item (T59)
registerWorker();
// T62: the page's errors go to the board's journal, and an error above every other Guard keeps a bar and a Reload
installErrorReporting();
// T175: the Home Screen app never zooms the page (levain's image viewer zooms the image); a browser tab keeps page zoom
lockZoom(document, isStandalone(q => matchMedia(q).matches, (navigator as { standalone?: boolean }).standalone === true));
createRoot(document.getElementById('root')!).render(<StrictMode><LevainProvider><Guard where="page" fallback={e => <PageFallback error={e} />}>{!DEMO && location.pathname === '/keys' ? <KeysPage /> : <App />}</Guard></LevainProvider></StrictMode>);
