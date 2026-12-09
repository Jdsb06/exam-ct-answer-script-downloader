import { examDetails, pdfFilename, portalOrigin, reviewLink, scanSource } from './core.mjs';
import { inspectPage } from './inspect.mjs';

const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const failed = { status: 'failed' };

async function inspect(tabId, includeLinks = false) {
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId },
      func: inspectPage,
      args: [includeLinks]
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

async function readReview(entry, origin, windowId) {
  if (entry.tabId !== undefined) {
    const page = await inspect(entry.tabId);
    if (reviewLink(page?.url, origin)?.id === entry.id) {
      const hit = scanSource(page, origin, entry.id);
      if (hit.status === 'ready') {
        return { ...hit, ...examDetails(page.heading), pageCount: page.pageCount };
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
    while (Date.now() < deadline) {
      const tab = await chrome.tabs.get(scratch.id);
      if (tab.status === 'complete') {
        if (portalOrigin(tab.url) !== origin) return { status: 'signIn' };
        page = await inspect(scratch.id);
        if (page?.login) return { status: 'signIn' };
        if (reviewLink(page?.url, origin)?.id === entry.id) {
          final = scanSource(page, origin, entry.id);
          if (final.status === 'ready' || final.status === 'ambiguous') {
            return { ...final, ...examDetails(page.heading), pageCount: page.pageCount };
          }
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
    return page?.results ? final : { status: 'timeout' };
  } catch {
    return failed;
  } finally {
    if (scratch?.id !== undefined) await chrome.tabs.remove(scratch.id).catch(() => {});
  }
}

async function processBatch(action, selectedIds) {
  const { entries, origin, windowId } = await catalogue();
  const selected = new Set(Array.isArray(selectedIds) ? selectedIds : []);
  const queue = entries.filter(entry => selected.has(entry.id));
  const results = new Map();

  async function run() {
    for (let entry = queue.shift(); entry; entry = queue.shift()) {
      const { status, url, course, title, pageCount } = await readReview(entry, origin, windowId);
      const result = { id: entry.id, status, course: course || entry.course, title: title || entry.title, pageCount };
      if (action === 'download' && status === 'ready') {
        try {
          result.downloadId = await chrome.downloads.download({
            url,
            filename: pdfFilename(result.title, entry.id, result.course),
            conflictAction: 'uniquify',
            saveAs: false
          });
          result.status = 'queued';
        } catch {
          result.status = 'failed';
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
    task = processBatch(message.action, message.ids);
  } else {
    return false;
  }

  task.then(respond, () => respond({ error: 'Could not read Exam CT. Reload your results and try again.' }));
  return true;
});
