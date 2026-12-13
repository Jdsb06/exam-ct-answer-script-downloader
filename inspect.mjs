// Chrome executes this function by value in the tab's isolated world.
export function inspectPage(includeLinks, includeComments) {
  const visible = node => Boolean(node?.getClientRects().length)
    && getComputedStyle(node).visibility === 'visible';
  const clean = text => (text ?? '').replace(/\s+/g, ' ').trim();
  const isPdf = value => /\.pdf(?:[?#]|$)/i.test(value ?? '');
  const viewer = document.querySelector('#scannedPdfDiv');
  const scan = viewer?.querySelector('#scannedPdf');
  const pageCount = Number(clean(scan?.querySelector('.pdfPageCount-scannedPdf')?.textContent)) || 0;
  const results = document.querySelector('#ResultsDiv');
  const heading = results?.querySelector('h5, h4, h3');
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

  function readComments() {
    const comments = [];
    const seen = new Set();
    const evaluatorName = /(?:(?:evaluator|examiner|grader)(?:['’]s|s['’])?|evaluation)\s+(?:comments?|feedback|remarks?)/i;
    const evaluatorLabel = new RegExp(`^${evaluatorName.source}\\s*:?$`, 'i');
    const evaluatorPrefix = new RegExp(`^${evaluatorName.source}\\s*:?`, 'i');
    const numberedPart = /^(?:(?:question|q\.?)\s*(?:no\.?\s*)?)?#?\s*(\d+(?:(?:\s*\([a-z\d]+\))|(?:\.[a-z\d]+)|[a-z])*)(?=$|\s|[:.)-])/i;
    const partOnly = /^(?:sub[ -]?part\s*|part\s*)?(\([a-z\d]+\)(?:\s*\([a-z\d]+\))*|[a-z\d]+)[.)]?$/i;
    const fields = '[data-evaluator-comment], [data-evaluator-feedback], .evaluator-comment, .evaluator-comments, .evaluatorComment, .evaluatorComments';
    const questionText = '[data-question-label], .question-number, .question-no, .question-label, .question-title, .part-label, .subpart-label';
    const headingText = 'h1, h2, h3, h4, h5, h6, [role="heading"], .card-header, .panel-heading';
    const blockTags = 'td, th, dt, dd, div, p, span, label, strong, b, button, summary';
    const tables = new Map();
    const displayText = node => (node?.innerText ?? '').trim();
    const questionNumber = value => numberedPart.exec(clean(value))?.[1];
    const partNumber = value => {
      const part = partOnly.exec(clean(value))?.[1];
      return part && (part.startsWith('(') ? part.replace(/\s+/g, '') : `(${part})`);
    };

    function add(text, question, part) {
      text = text.trim();
      if (!text || /^(?:[-–—]+|n\/?a|none|nil|no (?:evaluator )?(?:comments?|feedback|remarks?)(?: (?:available|provided|released))?)[.!]?$/i.test(clean(text))) return;
      const number = question?.replace(/\s+/g, '');
      const label = number ? `Question ${number}${part && !number.endsWith(part) ? part : ''}`
        : part ? `Part ${part}` : 'General comments';
      const key = `${label}\n${clean(text)}`;
      if (seen.has(key)) return;
      seen.add(key);
      comments.push({ label, text });
    }

    function questionFor(node) {
      let question;
      const parts = [];
      for (let section = node; section && results.contains(section); section = section.parentElement) {
        const { questionLabel, questionNumber: number, question: dataQuestion, partLabel, subpart, part: dataPart } = section.dataset;
        let part = partNumber(partLabel ?? subpart ?? dataPart);
        question ??= questionNumber(questionLabel ?? number ?? dataQuestion);
        for (const child of section.children) {
          if (!child.matches(`${questionText}, ${headingText}`) || !visible(child)) continue;
          const heading = displayText(child);
          if (/^(?:\(|part\b|sub[ -]?part\b)/i.test(heading)) part ??= partNumber(heading);
          if (child.matches(questionText) || /^q(?:uestion\b|[.\s\d])/i.test(heading)) question ??= questionNumber(heading);
        }
        if (part && part !== parts[0]) parts.unshift(part);
        // A complete question label is more specific than any enclosing section heading.
        if (question) break;
      }
      return { question, part: parts.join('') };
    }

    function columnsFor(table) {
      if (!tables.has(table)) {
        const headers = [...(table.tHead?.rows[0]?.cells ?? table.rows[0]?.cells ?? [])];
        const values = headers.map(cell => clean(displayText(cell)));
        tables.set(table, {
          header: headers[0]?.parentElement,
          comments: values.findIndex(value => evaluatorLabel.test(value)),
          question: values.findIndex(value => /^(?:questions?|q\.?)\s*(?:no\.?|number|#)?$/i.test(value)),
          part: values.findIndex(value => /^(?:sub[ -]?)?parts?$/i.test(value))
        });
      }
      return tables.get(table);
    }

    for (const node of results.querySelectorAll(`${fields}, ${headingText}, ${blockTags}, tr`)) {
      if (!visible(node) || viewer?.contains(node)) continue;
      const row = node.closest('tr');
      const table = row?.closest('table');
      const columns = table && columnsFor(table);
      if (columns?.comments >= 0 && (columns.question >= 0 || columns.part >= 0)) {
        if (node === row && row !== columns.header && visible(row.cells[columns.comments])) {
          const location = questionFor(row);
          add(displayText(row.cells[columns.comments]), questionNumber(displayText(row.cells[columns.question])) ?? location.question,
            partNumber(displayText(row.cells[columns.part])) ?? location.part);
        }
        continue;
      }
      const rawLabel = clean([...node.childNodes].filter(child => child.nodeType === 3 && child.textContent.trim())
        .map(child => child.textContent).join(' '));
      const prefix = rawLabel.match(/^([^:]+):\s*(.*)$/);
      const explicitlyLabeled = evaluatorLabel.test(rawLabel) || (prefix && evaluatorLabel.test(prefix[1]));
      const field = node.matches(fields);
      const isButton = node.matches('button, summary, [role="button"]');
      if (!field && !explicitlyLabeled) continue;
      if (field && node.querySelector(fields)) continue;

      let text = '';
      if (field) {
        text = node.getAttribute('data-evaluator-comment') || node.getAttribute('data-evaluator-feedback') || '';
      }
      if (!text && !isButton && !node.matches('th, dt') && !node.querySelector('textarea, select, input, [contenteditable]')) {
        text = displayText(node);
        if (explicitlyLabeled) text = text.replace(evaluatorPrefix, '').trim();
      }
      if (!text && explicitlyLabeled) {
        const sibling = node.nextElementSibling;
        if (isButton) {
          text = node.getAttribute('data-bs-content') || node.getAttribute('data-content') || '';
        } else if (visible(sibling) && !sibling.matches(`button, input, textarea, select, ${headingText}, [contenteditable]`)) {
          const value = displayText(sibling);
          if (!/^(?:student|candidate|your)\s+(?:comments?|feedback|remarks?)\b/i.test(value)) text = value;
        }
      }
      if (!text || evaluatorLabel.test(clean(text))) continue;
      const { question, part } = questionFor(node);
      add(text, question, part);
    }
    return comments;
  }

  return {
    url: location.href,
    heading: clean(heading?.textContent),
    login,
    results: Boolean(heading),
    viewer: Boolean(scan) && visible(viewer),
    pageCount,
    viewerPdfs,
    loadedPdfs,
    links,
    ...(includeComments && heading && !login ? { comments: readComments() } : {})
  };
}
