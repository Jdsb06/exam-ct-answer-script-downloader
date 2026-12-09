// Chrome executes this function by value in the tab's isolated world.
export function inspectPage(includeLinks) {
  const visible = node => Boolean(node?.getClientRects().length)
    && getComputedStyle(node).visibility === 'visible';
  const clean = text => (text ?? '').replace(/\s+/g, ' ').trim();
  const isPdf = value => /\.pdf(?:[?#]|$)/i.test(value ?? '');
  const viewer = document.querySelector('#scannedPdfDiv');
  const scan = viewer?.querySelector('#scannedPdf');
  const pageCount = Number(clean(scan?.querySelector('.pdfPageCount-scannedPdf')?.textContent)) || 0;
  const heading = document.querySelector('#ResultsDiv h5, #ResultsDiv h4, #ResultsDiv h3');
  const login = Boolean(document.querySelector('#loginForm, #loginBtn'))
    || location.pathname === '/login.jsp';
  const links = [];

  if (includeLinks) {
    const controls = document.querySelectorAll(
      'a[href*="mr.jsp"], [data-href*="mr.jsp"], [data-url*="mr.jsp"], [onclick*="mr.jsp"]'
    );
    for (const control of controls) {
      if (!visible(control)) continue;
      const direct = [control.getAttribute('href'), control.dataset.href, control.dataset.url]
        .find(value => value?.includes('mr.jsp'));
      // Some portal builds put a literal result URL in a button click handler.
      const embedded = /['"]((?:https:\/\/[^/'"]+)?(?:\/secure\/tests\/)?mr\.jsp\?[^'"]+)['"]/i
        .exec(control.getAttribute('onclick') ?? '')?.[1];
      const destination = embedded ?? direct;
      if (!destination) continue;
      let url;
      try {
        url = new URL(destination, location.href);
      } catch {
        continue;
      }
      const label = clean(control.getAttribute('aria-label') || control.title || control.textContent);
      const row = control.closest('tr, [data-exam-title], .card');
      const rowTitle = clean(row?.getAttribute('data-exam-title') ??
        row?.querySelector('th, .card-title')?.textContent);
      const useful = text => text.length > 3 && !/^(view|open|show|my)\s*(test\s+)?(results?|review)?$/i.test(text);
      const rowCell = [...(row?.querySelectorAll('td') ?? [])]
        .filter(cell => !cell.contains(control))
        .map(cell => clean(cell.textContent))
        .find(text => useful(text) && /\p{L}/u.test(text));
      links.push({ url: url.href, title: rowTitle || (useful(label) ? label : rowCell) || '' });
    }
  }

  const viewerPdfs = [...(scan?.querySelectorAll('a[href], iframe[src], embed[src], object[data]') ?? [])]
    .map(node => node.href || node.src || node.data).filter(isPdf);
  const loadedPdfs = scan ? performance.getEntriesByType('resource')
    .map(entry => entry.name).filter(isPdf) : [];
  return {
    url: location.href,
    heading: clean(heading?.textContent),
    login,
    results: Boolean(heading),
    viewer: Boolean(scan) && visible(viewer),
    pageCount,
    viewerPdfs,
    loadedPdfs,
    links
  };
}
