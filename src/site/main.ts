// Entry for the static share page (site/share.html). Bundled into the committed
// site/share.js by `npm run build:site` (vite.site.config.ts).
import { renderSharePage } from './sharePage';

const render = () => renderSharePage(document, location.hash);
render();
addEventListener('hashchange', render);
