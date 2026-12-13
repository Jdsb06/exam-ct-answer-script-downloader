import { examDetails, pdfFilename, portalOrigin, reviewLink, scanSource } from './core.mjs';
import { inspectPage } from './inspect.mjs';

const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const failed = { status: 'failed' };
const pdfPage = 'pdf-worker.html';
let openingPdfPage;

async function inspect(tabId, includeLinks = false, includeComments = false, openAnswerPanels = false) {
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId },
      func: inspectPage,
      args: [includeLinks, includeComments, openAnswerPanels]
    });
    return injection?.result ?? null;
  } catch {
    return null;
  }
}

async function catalogue() {
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const origin = portalOrigin(active?.url);
  if (!origin) return { notice: 'Open your Exam CT portal and sign in.', entries: [] };

  const current = await inspect(active.id, true);
  if (current?.login) return { notice: 'Sign in to Exam CT, then open your results.', entries: [] };
  if (!current) return { notice: 'Reload this Exam CT page and try again.', entries: [] };

  const entries = new Map();
  for (const candidate of current.links) {
    const link = reviewLink(candidate.url, origin);
    if (!link) continue;
    const details = examDetails(candidate.title);
    const previous = entries.get(link.id);
    if (!previous || (!previous.course && details.course) || (!previous.course && !previous.title)) {
      entries.set(link.id, { ...link, ...details, status: 'listed' });
    }
  }

  const tabs = await chrome.tabs.query({ url: `${origin}/*` });
  const reviewTabs = tabs.filter(tab => reviewLink(tab.url, origin));
  reviewTabs.sort((a, b) => Number(a.id === active.id) - Number(b.id === active.id));

  await Promise.all(reviewTabs.map(async tab => {
    tab.snapshot = tab.id === active.id ? current : await inspect(tab.id);
  }));

  for (const tab of reviewTabs) {
    const page = tab.snapshot;
    const link = reviewLink(page?.url, origin);
    if (!page?.results || !link) continue;
    const status = scanSource(page, origin, link.id).status;
    const existing = entries.get(link.id);
    if (existing?.status === 'ready' && status !== 'ready') {
      if (tab.id === active.id) existing.current = true;
      continue;
    }
    const details = examDetails(page.heading);
    entries.set(link.id, {
      ...link,
      tabId: tab.id,
      current: tab.id === active.id,
      course: details.course || existing?.course || '',
      title: details.title || existing?.title || '',
      pageCount: page.pageCount,
      status: status === 'ready' ? 'ready' : 'listed'
    });
  }

  const sorted = [...entries.values()].sort((a, b) => Number(Boolean(b.current)) - Number(Boolean(a.current)));
  const notice = sorted.length ? '' : 'Open a released result with an Answer Script, then reopen this extension.';
  return { notice, entries: sorted, origin, windowId: active.windowId };
}

async function readReview(entry, origin, windowId, includeComments) {
  const withDetails = (hit, page) => ({
    ...hit, ...examDetails(page.heading), pageCount: page.pageCount, comments: page.comments
  });
  if (entry.tabId !== undefined) {
    const page = await inspect(entry.tabId, false, includeComments);
    if (reviewLink(page?.url, origin)?.id === entry.id) {
      const hit = scanSource(page, origin, entry.id);
      if (hit.status === 'ready' && (!includeComments || !page.closedAnswers)) {
        return withDetails(hit, page);
      }
    }
  }

  let scratch;
  let page;
  try {
    scratch = await chrome.tabs.create({ url: entry.url, active: false, windowId });
    const deadline = Date.now() + 12_000;
    let final = { status: 'unavailable' };
    let missingViewerSince;
    let readySince;
    while (Date.now() < deadline) {
      const tab = await chrome.tabs.get(scratch.id);
      if (tab.status === 'complete') {
        if (portalOrigin(tab.url) !== origin) return { status: 'signIn' };
        page = await inspect(scratch.id, false, includeComments);
        if (page?.login) return { status: 'signIn' };
        if (reviewLink(page?.url, origin)?.id === entry.id) {
          final = scanSource(page, origin, entry.id);
          if (final.status === 'ready') {
            readySince ??= Date.now();
            if (includeComments && page.closedAnswers) {
              // Open read-only answer panels in the temporary tab so the user's review stays as it was.
              const expanded = await inspect(scratch.id, false, true, true);
              if (reviewLink(expanded?.url, origin)?.id !== entry.id || expanded?.closedAnswers || !expanded?.comments) {
                return withDetails({ status: 'commentsFailed' }, page);
              }
              return withDetails(final, expanded);
            }
            // On freshly opened reviews, let feedback render after the scan becomes ready.
            if (!includeComments || page.comments?.length || Date.now() - readySince >= 1_400) {
              return withDetails(final, page);
            }
          }
          if (final.status === 'ambiguous') return withDetails(final, page);
          // The result can render before CodeTantra finishes mounting the scan viewer.
          if (page.results && !page.viewer) {
            missingViewerSince ??= Date.now();
            if (Date.now() - missingViewerSince > 2_500) return final;
          } else {
            missingViewerSince = undefined;
          }
        } else if (page) {
          return { status: 'unavailable' };
        }
      }
      await pause(350);
    }
    return page?.results ? withDetails(final, page) : { status: 'timeout' };
  } catch {
    return failed;
  } finally {
    if (scratch?.id !== undefined) await chrome.tabs.remove(scratch.id).catch(() => {});
  }
}

async function openPdfPage() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [chrome.runtime.getURL(pdfPage)]
  });
  if (!contexts.length) {
    await chrome.offscreen.createDocument({
      url: pdfPage,
      reasons: ['BLOBS'],
      justification: 'Create a temporary PDF download with evaluator comments appended.'
    });
  }
}

async function createCommentedPdf(data) {
  openingPdfPage ??= openPdfPage().finally(() => { openingPdfPage = undefined; });
  await openingPdfPage;
  const reply = await chrome.runtime.sendMessage({ target: pdfPage, action: 'appendComments', ...data });
  return reply?.url;
}

function releasePdf(url) {
  return chrome.runtime.sendMessage({ target: pdfPage, action: 'release', url }).catch(() => {});
}

chrome.downloads.onChanged.addListener(async ({ id, state }) => {
  if (state?.current !== 'complete' && state?.current !== 'interrupted') return;
  try {
    const [item] = await chrome.downloads.search({ id });
    if (item?.url?.startsWith(`blob:${chrome.runtime.getURL('')}`)) await releasePdf(item.url);
  } catch {
    // The offscreen page also expires its temporary URLs.
  }
});

async function processBatch(action, selectedIds, includeComments) {
  const { entries, origin, windowId } = await catalogue();
  const selected = new Set(Array.isArray(selectedIds) ? selectedIds : []);
  const queue = entries.filter(entry => selected.has(entry.id));
  const results = new Map();

  async function run() {
    for (let entry = queue.shift(); entry; entry = queue.shift()) {
      const { status, url, course, title, pageCount, comments } = await readReview(entry, origin, windowId, includeComments);
      const result = { id: entry.id, status, course: course || entry.course, title: title || entry.title, pageCount };
      if (action === 'download' && status === 'ready') {
        let mergedUrl;
        try {
          if (includeComments) {
            result.commentCount = comments?.length ?? 0;
            if (result.commentCount) {
              mergedUrl = await createCommentedPdf({ url, origin, comments });
              if (!mergedUrl) throw new Error('Could not create the commented PDF');
            }
          }
          result.downloadId = await chrome.downloads.download({
            url: mergedUrl || url,
            filename: pdfFilename(result.title, entry.id, result.course, Boolean(mergedUrl)),
            conflictAction: 'uniquify',
            saveAs: false
          });
          result.status = 'queued';
        } catch {
          if (mergedUrl) await releasePdf(mergedUrl);
          result.status = result.commentCount && !mergedUrl ? 'commentsFailed' : 'failed';
        }
      }
      results.set(entry.id, result);
    }
  }

  const count = queue.length;
  await Promise.all(Array.from({ length: Math.min(3, count) }, run));
  return { results: [...results.values()], missing: selected.size - count };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.url !== chrome.runtime.getURL('popup.html')) return false;

  let task;
  if (message?.action === 'catalogue') {
    task = catalogue().then(({ entries, notice }) => ({
      notice,
      entries: entries.map(({ id, current, course, title, pageCount, status }) => ({ id, current, course, title, pageCount, status }))
    }));
  } else if (message?.action === 'check' || message?.action === 'download') {
    task = processBatch(message.action, message.ids, message.action === 'download' && message.includeComments === true);
  } else {
    return false;
  }

  task.then(respond, () => respond({ error: 'Could not read Exam CT. Reload your results and try again.' }));
  return true;
});
