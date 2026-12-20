'use strict';
/* Router. #/ home, #/plans, #/plan/:id, #/plan/:id/import, #/s/:token (shared, read-only). */
const root = $('#app');
let cleanup = null, routeNo = 0;

async function route() {
  const me = ++routeNo;
  if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  $$('dialog').forEach(d => d.close());
  Auth.reset(); Auth.onChange(refreshAccount);
  window.scrollTo(0, 0);
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  let fn, title = 'Shaadi Seating: wedding seating plans for hundreds of guests';
  if (parts[0] === 'plans') { fn = () => renderPlans(root); title = 'My plans, Shaadi Seating'; }
  else if (parts[0] === 'plan' && parts[1]) { fn = () => renderEditor(root, parts[1], parts[2]); title = 'Seating plan, Shaadi Seating'; }
  else if (parts[0] === 's' && parts[1]) { fn = () => renderShared(root, parts[1]); title = 'Seating plan, Shaadi Seating'; }
  else fn = () => renderHome(root);
  document.title = title;
  const c = await fn();
  if (me !== routeNo) { try { c && c(); } catch { /* superseded */ } return; }   // route changed while loading
  cleanup = c || null;
}
window.addEventListener('hashchange', route);
route();
