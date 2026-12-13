import { appendEvaluatorComments } from './comments-pdf.mjs';

const temporaryUrls = new Map();

function release(url) {
  if (!temporaryUrls.has(url)) return;
  clearTimeout(temporaryUrls.get(url));
  temporaryUrls.delete(url);
  URL.revokeObjectURL(url);
}

async function prepareDownload({ url, origin, comments, marks, totalScore }) {
  const response = await fetch(url, {
    credentials: new URL(url).origin === origin ? 'include' : 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(25_000)
  });
  if (!response.ok) throw new Error('Could not fetch the answer script');
  const pdf = await appendEvaluatorComments(await response.arrayBuffer(), comments, { marks, totalScore });
  const downloadUrl = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }));
  temporaryUrls.set(downloadUrl, setTimeout(() => release(downloadUrl), 5 * 60_000));
  return { url: downloadUrl };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.target !== 'pdf-worker.html' || sender.id !== chrome.runtime.id || sender.tab) return false;
  if (message.action === 'release') {
    release(message.url);
    return false;
  }
  if (message.action !== 'appendComments') return false;
  prepareDownload(message).then(respond, () => respond({}));
  return true;
});
