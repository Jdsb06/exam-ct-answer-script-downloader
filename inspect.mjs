// Chrome executes this function by value in the tab's isolated world.
export async function inspectPage(includeLinks, includeComments, openAnswerPanels = false, includeQuestions = false) {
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

  const answerState = control => clean(control.matches('input') ? control.value : control.innerText || control.textContent).toLowerCase();
  const answerControl = 'button, a, [role="button"], input[type="button"]';

  function scorePair(node) {
    if (!visible(node)) return null;
    const score = /^([-\u2212+]?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(clean(node.innerText));
    return score ? `${score[1].replace('\u2212', '-')} / ${score[2]}` : null;
  }

  function feedbackLabel(question, part, section) {
    const number = question?.replace(/\s+/g, '');
    const location = number ? `Question ${number}${part && !number.endsWith(part) ? part : ''}`
      : part ? `Part ${part}` : 'General comments';
    return section ? `Section Q${section} / ${location}` : location;
  }

  function reviewAnswers(includeParts = false) {
    const states = includeParts ? /^(?:view|hide) (?:answer|parts)$/ : /^(?:view|hide) answer$/;
    const controls = [...document.querySelectorAll(answerControl)].filter(control =>
      states.test(answerState(control)) && visible(control) && !viewer?.contains(control));
    const containsOtherAnswer = (node, control) => controls.some(other => other !== control && node?.contains(other));
    const answers = [];
    for (const control of controls) {
      let row = control.parentElement;
      let question;
      for (; row && row !== document.body && !containsOtherAnswer(row, control); row = row.parentElement) {
        // CodeTantra's question cards put Q No. in the first cell of the row.
        const cell = row.firstElementChild;
        if (cell && !cell.contains(control)) {
          question = /^(\d+(?:\s*\([a-z\d]+\)|[.\-][a-z\d]+|[a-z])*)\.?$/i.exec(clean(cell.innerText))?.[1];
          if (question) break;
        }
      }
      if (!question) continue;

      const id = control.getAttribute('aria-controls') || [control.dataset.bsTarget, control.dataset.target, control.getAttribute('href')]
        .find(value => /^#[^\s]+$/.test(value ?? ''))?.slice(1);
      const target = id && document.getElementById(id);
      // CodeTantra provides the complete answer body behind its visible Bootstrap toggle.
      const releasedPanel = control.matches('button.viewAnswerBtn[data-toggle="collapse"]')
        && target?.matches('.questionBody.ct-qid') && target.closest('.card') === control.closest('.card')
        && target.querySelector(':scope > .card-body') ? target : null;
      const scopes = [row];
      if (target && !containsOtherAnswer(target, control)) scopes.push(target);
      for (let parent = row.parentElement; parent && parent !== results && parent !== document.body
        && !containsOtherAnswer(parent, control); parent = parent.parentElement) {
        scopes.push(parent);
      }
      const following = row.nextElementSibling;
      if (following && !containsOtherAnswer(following, control) && (row.tagName !== 'TR' || following.cells?.length === 1)) {
        scopes.push(following);
      }

      let section;
      for (let group = row.parentElement; group && group !== results && group !== document.body && !section; group = group.parentElement) {
        for (const child of group.children) {
          if (child.contains(row)) break;
          if (containsOtherAnswer(child, control)) continue;
          const firstLine = (child.innerText ?? '').trim().split('\n', 1)[0];
          section = /^q\s*(\d+)[.:-]\s*\p{L}/iu.exec(firstLine)?.[1];
          if (section) break;
        }
      }
      const header = row.closest('.userScore.card')?.querySelector(':scope > .card-header > .row')
        ?? row.closest('table')?.tHead?.rows[0];
      const marksColumn = [...(header?.children ?? [])].findIndex(cell => /^marks$/i.test(clean(cell.innerText)));
      const score = scorePair(row.children[marksColumn]);
      answers.push({ control, question: question.replace(/\s+/g, ''), section, scopes, releasedPanel, score });
    }
    return answers;
  }

  function canOpen(control) {
    if (control.matches(':disabled') || control.getAttribute('aria-disabled') === 'true') return false;
    if (control.form && control.type !== 'button') return false;
    const href = control.getAttribute('href');
    return !href || href.startsWith('#') || /^javascript:\s*void\(0\);?$/i.test(href);
  }

  const needsExpansion = ({ control, releasedPanel }) => !releasedPanel && answerState(control) === 'view answer'
    && control.getAttribute('aria-expanded') !== 'true';

  async function expandAnswers(answers) {
    const closed = answers.filter(needsExpansion);
    if (!closed.length) return;
    const deadline = Date.now() + 6_000;
    let changedAt = Date.now();
    const observer = new MutationObserver(() => { changedAt = Date.now(); });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['class', 'hidden', 'aria-busy', 'aria-expanded'] });
    try {
      for (const { control } of closed) {
        if (answerState(control) === 'view answer' && canOpen(control)) control.click();
      }
      while (Date.now() < deadline) {
        const stillClosed = closed.some(({ control }) => control.isConnected && answerState(control) === 'view answer'
          && control.getAttribute('aria-expanded') !== 'true');
        const loading = closed.some(({ scopes }) => scopes.some(scope =>
          [...scope.querySelectorAll('[aria-busy="true"], .spinner-border, .spinner-grow')].some(visible)));
        if (!stillClosed && !loading && Date.now() - changedAt >= 700) break;
        await new Promise(resolve => setTimeout(resolve, 200));
      }
    } finally {
      observer.disconnect();
    }
  }

  function questionPanels() {
    return reviewAnswers(true).filter(({ control, releasedPanel }) =>
      releasedPanel && results.contains(control) && canOpen(control));
  }

  const closedQuestionPanel = ({ control, releasedPanel }) =>
    answerState(control).startsWith('view ') || releasedPanel.matches('.collapsing') || !visible(releasedPanel);

  async function expandQuestions() {
    const clicked = new Set();
    const deadline = Date.now() + 6_000;
    do {
      const closed = questionPanels().filter(closedQuestionPanel);
      if (!closed.length) return;
      for (const { control } of closed) {
        if (!clicked.has(control) && !control.closest('.collapsing') && answerState(control).startsWith('view ')) {
          clicked.add(control);
          control.click();
        }
      }
      // Opening a parent question can reveal more controls for its parts.
      await new Promise(resolve => setTimeout(resolve, 150));
    } while (Date.now() < deadline);
  }

  async function readQuestions(panels) {
    const questions = [];
    for (const panel of panels) {
      if (closedQuestionPanel(panel)) continue;
      const { question, section, releasedPanel } = panel;
      const prompts = releasedPanel.querySelectorAll(':scope > .card-body > .questionText');
      const blocks = [];
      let text = '';
      const flush = () => {
        const value = text.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
        if (value) blocks.push({ text: value });
        text = '';
      };

      // Keep inline images in reading order with the text on either side of them.
      async function read(node) {
        if (node.nodeType === Node.TEXT_NODE) {
          text += node.textContent.replace(/\s+/g, ' ');
          return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE || !visible(node)
          || node.matches('script, style, noscript, template, [aria-hidden="true"]')) return;
        if (node.matches('img, svg')) {
          flush();
          const alt = clean(node.getAttribute('alt') || node.getAttribute('aria-label'));
          let src = node.currentSrc || node.src || '';
          try {
            if (node.matches('svg')) {
              const xml = new XMLSerializer().serializeToString(node);
              src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
            } else if (src.startsWith('blob:') && new URL(src).origin === location.origin) {
              // A blob in a temporary review tab expires as soon as the tab closes.
              const response = await fetch(src, { signal: AbortSignal.timeout(3_000) });
              const image = await response.blob();
              src = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = () => reject(reader.error);
                reader.readAsDataURL(image);
              });
            }
          } catch {
            src = '';
          }
          blocks.push({ image: src, alt });
          return;
        }
        const block = node.matches('address, article, blockquote, br, div, h1, h2, h3, h4, h5, h6, li, p, pre, section, tr');
        if (block && text && !text.endsWith('\n')) text += '\n';
        if (node.matches('li')) {
          const list = node.parentElement;
          text += list?.matches('ol') ? `${[...list.children].indexOf(node) + 1}. ` : '• ';
        }
        for (const child of node.childNodes) await read(child);
        if (node.matches('td, th')) text += ' | ';
        if (block && text && !text.endsWith('\n')) text += '\n';
      }

      for (const prompt of prompts) {
        // The editor itself can use display: contents on some portal layouts.
        for (const child of prompt.childNodes) await read(child);
        flush();
      }
      if (blocks.length) questions.push({ label: feedbackLabel(question, '', section), blocks });
    }
    return questions;
  }

  function readComments(answers) {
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
    const blockTags = 'td, th, dt, dd, div, p, span, label, strong, b, button, summary, textarea[aria-label], textarea[aria-labelledby]';
    const tables = new Map();
    const displayText = node => (node?.innerText ?? '').trim();
    const questionNumber = value => numberedPart.exec(clean(value))?.[1];
    const partNumber = value => {
      const part = partOnly.exec(clean(value))?.[1];
      return part && (part.startsWith('(') ? part.replace(/\s+/g, '') : `(${part})`);
    };

    function add(text, question, part, section) {
      text = text.trim();
      if (!text || /^(?:[-–—]+|n\/?a|none|nil|no (?:evaluator )?(?:comments?|feedback|remarks?)(?: (?:available|provided|released))?)[.!]?$/i.test(clean(text))) return;
      const label = feedbackLabel(question, part, section);
      const key = `${label}\n${clean(text)}`;
      if (seen.has(key)) return;
      seen.add(key);
      comments.push({ label, text });
    }

    function visibleWithinPanel(field, panel) {
      for (let node = field; node && node !== panel; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (node.hidden || node.getAttribute('aria-hidden') === 'true' || style.display === 'none' || style.visibility !== 'visible') return false;
      }
      return true;
    }

    for (const { releasedPanel, question, section } of answers) {
      if (!releasedPanel) continue;
      for (const field of releasedPanel.querySelectorAll('textarea[readonly], textarea[disabled]')) {
        if (evaluatorLabel.test(clean(field.previousElementSibling?.textContent)) && visibleWithinPanel(field, releasedPanel)) {
          add(field.value, question, '', section);
        }
      }
    }

    function questionFor(node) {
      const answer = answers.find(({ scopes }) => scopes.some(scope => scope.contains(node)));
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
      const number = answer && !question?.startsWith(`${answer.question}(`) ? answer.question : question;
      return { question: number, part: parts.join(''), section: answer?.section };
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

    const selector = `${fields}, ${headingText}, ${blockTags}, tr`;
    const nodes = new Set(results.querySelectorAll(selector));
    for (const { scopes } of answers) {
      for (const scope of scopes) {
        if (results.contains(scope)) continue;
        if (scope.matches(selector)) nodes.add(scope);
        for (const node of scope.querySelectorAll(selector)) nodes.add(node);
      }
    }

    const textAreaLabel = field => clean(field.getAttribute('aria-label') || [...(field.labels ?? [])]
      .map(label => label.innerText).join(' ') || (field.getAttribute('aria-labelledby') ?? '').split(/\s+/)
      .map(id => document.getElementById(id)?.innerText).join(' '));
    const evaluatorValue = field => {
      if (!field?.matches('textarea') || !visible(field)) return '';
      const label = textAreaLabel(field);
      return !label || evaluatorLabel.test(label) ? field.value : '';
    };

    function valueAfterLabel(label) {
      const labelText = clean(displayText(label));
      for (let wrapper = label; wrapper && clean(displayText(wrapper)) === labelText; wrapper = wrapper.parentElement) {
        const sibling = wrapper.nextElementSibling;
        const siblingText = clean(displayText(sibling));
        if (/^(?:student|candidate|your)\s+(?:comments?|feedback|remarks?)\b/i.test(siblingText)) break;
        const fields = sibling?.matches('textarea') ? [sibling] : sibling?.querySelectorAll('textarea');
        if (fields?.length === 1) return evaluatorValue(fields[0]);
        if (sibling) break;
      }
      return '';
    }

    for (const node of nodes) {
      if (!visible(node) || viewer?.contains(node)) continue;
      const row = node.closest('tr');
      const table = row?.closest('table');
      const columns = table && columnsFor(table);
      if (columns?.comments >= 0 && (columns.question >= 0 || columns.part >= 0)) {
        if (node === row && row !== columns.header && visible(row.cells[columns.comments])) {
          const location = questionFor(row);
          const cell = row.cells[columns.comments];
          add(evaluatorValue(cell.querySelector('textarea')) || displayText(cell), questionNumber(displayText(row.cells[columns.question])) ?? location.question,
            partNumber(displayText(row.cells[columns.part])) ?? location.part, location.section);
        }
        continue;
      }
      const rawLabel = clean([...node.childNodes].filter(child => child.nodeType === 3 && child.textContent.trim())
        .map(child => child.textContent).join(' '));
      const prefix = rawLabel.match(/^([^:]+):\s*(.*)$/);
      const explicitlyLabeled = evaluatorLabel.test(rawLabel) || (prefix && evaluatorLabel.test(prefix[1]))
        || (node.matches('textarea') && evaluatorLabel.test(textAreaLabel(node)));
      const field = node.matches(fields);
      const isButton = node.matches('button, summary, [role="button"]');
      if (!field && !explicitlyLabeled) continue;
      if (field && node.querySelector(fields)) continue;

      let text = '';
      if (field) {
        text = node.getAttribute('data-evaluator-comment') || node.getAttribute('data-evaluator-feedback') || '';
      }
      if (!text && (field || explicitlyLabeled)) {
        text = evaluatorValue(node) || evaluatorValue(node.control) || evaluatorValue(node.querySelector('textarea'));
        if (!text && explicitlyLabeled && !node.matches('textarea')) text = valueAfterLabel(node);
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
      const { question, part, section } = questionFor(node);
      add(text, question, part, section);
    }
    return comments;
  }

  let questionDetails;
  if (includeQuestions && heading && !login && location.pathname === '/secure/tests/mr.jsp') {
    if (openAnswerPanels) await expandQuestions();
    const panels = questionPanels();
    questionDetails = {
      questions: await readQuestions(panels),
      incompleteQuestions: panels.some(closedQuestionPanel)
    };
  }

  let feedback;
  if (includeComments && heading && !login) {
    let answers = reviewAnswers();
    if (openAnswerPanels && location.pathname === '/secure/tests/mr.jsp') {
      await expandAnswers(answers);
      answers = reviewAnswers();
    }
    feedback = {
      comments: readComments(answers),
      marks: answers.filter(answer => answer.score).map(({ question, section, score }) => ({
        label: feedbackLabel(question, '', section), score
      })),
      totalScore: scorePair(results.querySelector('#userMarks')),
      closedAnswers: answers.filter(needsExpansion).length
    };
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
    ...feedback,
    ...questionDetails
  };
}
