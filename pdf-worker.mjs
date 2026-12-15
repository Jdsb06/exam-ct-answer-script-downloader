import { appendReviewMaterials } from './comments-pdf.mjs';

const temporaryUrls = new Map();

function release(url) {
  if (!temporaryUrls.has(url)) return;
  clearTimeout(temporaryUrls.get(url));
  temporaryUrls.delete(url);
  URL.revokeObjectURL(url);
}

async function loadQuestionImage(src, origin) {
  const url = new URL(src);
  const inline = url.protocol === 'data:' && /^data:image\/[a-z0-9.+-]+[;,]/i.test(src);
  if (!inline && (url.protocol !== 'https:' || url.username || url.password)) {
    throw new Error('Unsupported question image URL');
  }
  const response = await fetch(url, {
    credentials: url.origin === origin ? 'include' : 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) throw new Error('Could not fetch a question image');
  return response.blob();
}

async function prepareDownload({ url, origin, comments, marks, totalScore, questions }) {
  const response = await fetch(url, {
    credentials: new URL(url).origin === origin ? 'include' : 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(25_000)
  });
  if (!response.ok) throw new Error('Could not fetch the answer script');
  const { bytes, missingQuestionImages } = await appendReviewMaterials(await response.arrayBuffer(), {
    comments, marks, totalScore, questions, loadImage: src => loadQuestionImage(src, origin)
  });
  const downloadUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  temporaryUrls.set(downloadUrl, setTimeout(() => release(downloadUrl), 5 * 60_000));
  return { url: downloadUrl, missingQuestionImages };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.target !== 'pdf-worker.html' || sender.id !== chrome.runtime.id || sender.tab) return false;
  if (message.action === 'release') {
    release(message.url);
    return false;
  }
  if (message.action !== 'appendReview') return false;
  prepareDownload(message).then(respond, () => respond({}));
  return true;
});
