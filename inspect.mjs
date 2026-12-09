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
    const selector = 'a[href*="mr.jsp"], [data-href*="mr.jsp"], [data-url*="mr.jsp"], [onclick*="mr.jsp"]';
    const headings = '.card-header, .card-title, .panel-heading, .panel-title, .test-title, .exam-title, [title*="/"], [data-original-title*="/"], [role="heading"], h2, h3, h4, h5, h6';
    const meaningful = text => /\p{L}/u.test(text) && !/^(?:(?:click|tap)(?: here)?(?: to)?\s+)?(?:see|view|open|show|check|my)\s*(?:(?:the|my|your|exam|test)\s+)*(?:results?|review|answers?)?\s*[.!:]?$/i.test(text);
    const titleFrom = (node, ...attributes) => node
      ? [...attributes.map(attribute => node.getAttribute(attribute)), node.textContent].map(clean).find(meaningful) || ''
      : '';
    const titleNodes = region => [...region.querySelectorAll(headings)]
      .filter(visible)
      .map(node => titleFrom(node, 'data-exam-title', 'title', 'data-original-title'))
      .filter(Boolean);

    for (const control of document.querySelectorAll(selector)) {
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

      const card = control.closest('[data-exam-title], .card, .panel, .test-card, .exam-card, tr');
      let title = clean(card?.getAttribute('data-exam-title'));
      if (!meaningful(title)) title = '';
      if (!title && card) {
        title = titleNodes(card)[0] || [...card.querySelectorAll('th, td')]
          .filter(cell => !cell.contains(control))
          .map(cell => titleFrom(cell, 'title'))
          .find(Boolean) || '';
      }

      // Some result cards use a plain container with a heading beside the review button.
      for (let container = control.parentElement; !title && !card && container && container !== document.body;
        container = container.parentElement) {
        if ([...container.querySelectorAll(selector)].filter(visible).length > 1) break;
        const titles = new Set(titleNodes(container));
        if (titles.size > 1) break;
        title = titles.values().next().value || '';
      }

      links.push({ url: url.href, title: title || titleFrom(control, 'data-exam-title', 'aria-label', 'title', 'data-original-title') });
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
