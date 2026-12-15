import assert from 'node:assert/strict';
import test from 'node:test';
import { examDetails, pdfFilename, portalOrigin, reviewLink, scanSource } from '../core.mjs';
import { appendEvaluatorComments, appendReviewMaterials } from '../comments-pdf.mjs';
import { PDFDocument, PDFName } from '../vendor/pdf-lib.mjs';

const origin = 'https://campus-exams.codetantra.com';
const review = id => `${origin}/secure/tests/mr.jsp?tsi=${id}`;
const archive = 'https://ct-public-bucket.s3.ap-south-1.amazonaws.com';
const path = id => `/dmi/t-off/123/${id}/student-reference/booklet.pdf`;
const unsigned = id => archive + path(id);
const sign = (url, timestamp, expires = 3600) => {
  const date = new Date(timestamp).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  return `${url}?X-Amz-Date=${date}&X-Amz-Expires=${expires}&X-Amz-Signature=fixture-only`;
};
const viewer = (loadedPdfs = [], viewerPdfs = []) => ({ viewer: true, loadedPdfs, viewerPdfs });

test('normalizes result links and refuses non-review, foreign portal and lookalike URLs', () => {
  assert.deepEqual(reviewLink(`${review(101)}&context=listing#answer`, origin), { id: '101', url: review(101) });
  assert.equal(reviewLink(`${origin}/secure/tests/take.jsp?tsi=101`, origin), null);
  assert.equal(reviewLink('https://different.codetantra.com/secure/tests/mr.jsp?tsi=101', origin), null);
  assert.equal(portalOrigin('https://codetantra.com.example.org/'), null);
  assert.equal(portalOrigin('https://anyone@campus-exams.codetantra.com/'), null);
});

test('detects the original loaded scan and ignores unrelated and wrong-paper PDFs', () => {
  const found = scanSource(viewer([
    `${origin}/secure/tests/answer-key.pdf`,
    unsigned(102),
    `https://example.org${path(101)}`,
    unsigned(101)
  ]), origin, '101');
  assert.deepEqual(found, { status: 'ready', url: unsigned(101) });
  assert.deepEqual(scanSource({ ...viewer([unsigned(101)]), viewer: false }, origin, '101'), { status: 'unavailable' });
  assert.deepEqual(scanSource(viewer([unsigned(102)]), origin, '101'), { status: 'missing' });
});

test('uses the freshest signature for the same scan and rejects expired or ambiguous links', () => {
  const now = Date.UTC(2030, 0, 1, 12);
  const old = sign(unsigned(101), now - 3_700_000);
  const fresh = sign(unsigned(101), now - 30_000);
  assert.equal(scanSource(viewer([old]), origin, '101', now).status, 'expired');
  assert.equal(scanSource(viewer([fresh, old]), origin, '101', now).url, fresh);
  assert.equal(scanSource(viewer([fresh, unsigned(101).replace('booklet.pdf', 'another.pdf')]), origin, '101', now).status, 'ambiguous');
});

test('honors a same-site PDF explicitly linked in the Answer Script viewer', () => {
  const exact = `${origin}/authorized/booklet.pdf`;
  assert.equal(scanSource(viewer([unsigned(101)], [exact]), origin, '101').url, exact);
  assert.equal(scanSource(viewer([], [`https://example.org/booklet.pdf`]), origin, '101').status, 'missing');
});

test('keeps the full course name and assessment from result and review headings', () => {
  const card = 'CS 101/Computer Science/Term I [2026–27]/CS 101 Midterm';
  const expected = { course: 'CS 101 — Computer Science', title: 'CS 101 Midterm' };
  assert.deepEqual(examDetails(card), expected);
  assert.deepEqual(examDetails(`${card} [#101] Student [STUDENT01] - student@example.test`), expected);
  assert.deepEqual(examDetails('CS 101/Computer Science/Term I'), { ...expected, title: '' });
  assert.deepEqual(examDetails('Standalone Midterm'), { course: '', title: 'Standalone Midterm' });
});

test('makes distinct safe download filenames with course and assessment', () => {
  const filename = pdfFilename('CS 101 Midterm', '101', 'CS 101 — Computer Science');
  assert.equal(filename, 'Exam CT Answer Scripts/101 - CS 101 Computer Science - CS 101 Midterm - Answer Script.pdf');
  assert.equal(pdfFilename('../../Other\u005Cfolder', '103').split('/').length, 2);
  assert.match(pdfFilename('Midterm', '101', '𐐀'.repeat(100)), / - Midterm - Answer Script\.pdf$/);
  assert.match(pdfFilename('Midterm', '101', '', { withComments: true, withMarks: true }), / - Answer Script - With Evaluator Comments\.pdf$/);
  assert.match(pdfFilename('Midterm', '101', '', { withMarks: true }), / - Answer Script - With Marks\.pdf$/);
});

test('checks a result list and downloads only the selected papers, refreshing stale scan links', async () => {
  const now = Date.now();
  const discoveries = [];
  const removed = [];
  const downloads = [];
  const messages = [];
  const inspections = [];
  let offscreen = false;
  let failMerge = false;
  let rejectBlobDownload = false;
  let failAnswerExpansion = false;
  let failFeedbackInspection = false;
  let reviewWithPanels;
  const makePage = (id, url) => ({
    url: review(id), results: true, heading: `CS ${id}/Computer Science/Term I/Exam ${id} [#${id}] Student`,
    ...viewer([url]), pageCount: 16, links: []
  });
  const tabs = new Map([
    [1, { id: 1, windowId: 1, url: `${origin}/secure/home.jsp` }],
    [2, { id: 2, windowId: 1, url: review(101) }]
  ]);
  const pages = new Map([
    [1, {
      links: [
        { url: review(101), title: '' },
        { url: review(101), title: 'CS 101/Computer Science/Term I/Exam 101' },
        { url: review(102), title: 'CS 102/Algorithms/Term I/Exam 102' },
        { url: `${origin}/secure/tests/take.jsp?tsi=999`, title: 'Start' }
      ]
    }],
    [2, makePage(101, sign(unsigned(101), now - 4_000_000))]
  ]);
  let listener;
  globalThis.chrome = {
    runtime: {
      getURL: value => `chrome-extension://fixture/${value}`,
      onMessage: { addListener: fn => { listener = fn; } },
      getContexts: async () => offscreen ? [{}] : [],
      sendMessage: async message => {
        messages.push(message);
        return failMerge ? {} : {
          url: 'blob:chrome-extension://fixture/commented',
          missingQuestionImages: message.questions?.length ? 1 : 0
        };
      }
    },
    offscreen: { createDocument: async () => { offscreen = true; } },
    scripting: {
      executeScript: async ({ target, args }) => {
        inspections.push({ tabId: target.tabId, args });
        const source = pages.get(target.tabId);
        const page = source && { ...source };
        if (page && !args[1]) {
          delete page.comments;
          delete page.marks;
          delete page.totalScore;
        }
        if (page && !args[3]) delete page.questions;
        if (args[1] && failFeedbackInspection) throw new Error('The comments could not be read');
        if (args[2]) {
          assert.notEqual(target.tabId, 2, 'Only the temporary tab should open collapsed answers');
          if (!failAnswerExpansion) return [{ result: { ...page, comments: reviewWithPanels.comments, closedAnswers: 0 } }];
        }
        return [{ result: page }];
      }
    },
    tabs: {
      query: async options => options.active ? [tabs.get(1)] : [...tabs.values()],
      create: async ({ url, active }) => {
        assert.equal(active, false);
        discoveries.push(url);
        const id = reviewLink(url, origin).id;
        const tab = { id: 20 + discoveries.length, url, status: 'complete' };
        tabs.set(tab.id, tab);
        pages.set(tab.id, id === '101' && reviewWithPanels ? reviewWithPanels : makePage(id, sign(unsigned(id), now)));
        return tab;
      },
      get: async id => tabs.get(id),
      remove: async id => { removed.push(id); tabs.delete(id); pages.delete(id); }
    },
    downloads: {
      onChanged: { addListener() {} },
      download: async info => {
        if (rejectBlobDownload && info.url.startsWith('blob:')) throw new Error('Could not queue the generated PDF');
        downloads.push(info);
        return downloads.length;
      }
    }
  };

  try {
    await import('../background.mjs');
    const sender = { url: 'chrome-extension://fixture/popup.html' };
    const send = message => new Promise(resolve => listener(message, sender, resolve));
    const catalog = await send({ action: 'catalogue' });
    assert.deepEqual(catalog.entries.map(item => item.id), ['101', '102']);
    assert.deepEqual(catalog.entries.map(item => item.course), ['CS 101 — Computer Science', 'CS 102 — Algorithms']);
    assert.ok(catalog.entries.every(item => !('url' in item)));
    const checked = await send({ action: 'check', ids: ['101'] });
    assert.equal(checked.results[0].status, 'ready');
    assert.equal(downloads.length, 0);
    const result = await send({ action: 'download', ids: ['101', '101', '999'] });
    assert.equal(result.missing, 1);
    assert.deepEqual(result.results.map(item => item.status), ['queued']);
    assert.equal(downloads.length, 1);
    assert.equal(downloads[0].url, sign(unsigned(101), now));
    assert.equal(downloads[0].conflictAction, 'uniquify');
    assert.equal(downloads[0].filename, 'Exam CT Answer Scripts/101 - CS 101 Computer Science - Exam 101 - Answer Script.pdf');
    assert.deepEqual(discoveries, [review(101), review(101)]);
    assert.equal(removed.length, 2);
    assert.equal(listener({ action: 'download', ids: ['102'] }, { url: origin }, () => {}), false);
    assert.ok(inspections.every(({ args: [, includeComments, openAnswers] }) => !includeComments && !openAnswers));
    assert.equal(messages.length, 0);

    const comments = [{ label: 'Question 1(b)', text: 'Explain this step.' }];
    const marks = [{ label: 'Question 1(b)', score: '0 / 3' }, { label: 'Question 2', score: '3.5 / 4' }];
    const totalScore = '3.5 / 7';
    reviewWithPanels = { ...makePage(101, unsigned(101)), comments, marks, totalScore, closedAnswers: 1 };
    pages.set(2, { ...reviewWithPanels, comments: [] });
    tabs.set(3, { id: 3, windowId: 1, url: review(102) });
    pages.set(3, { ...makePage(102, unsigned(102)), comments: [] });
    const annotated = await send({ action: 'download', ids: ['101', '102'], includeComments: true });
    assert.deepEqual(annotated.results.map(({ id, status, commentCount }) => [id, status, commentCount]).sort(), [
      ['101', 'queued', 1], ['102', 'queued', 0]
    ]);
    assert.deepEqual(messages[0].comments, comments);
    assert.deepEqual(messages[0].marks, marks);
    assert.equal(messages[0].totalScore, totalScore);
    assert.ok(annotated.results.every(item => !('comments' in item) && !('marks' in item)));
    assert.equal(annotated.results.find(item => item.id === '101').marksIncluded, true);
    assert.equal(downloads.find(item => item.filename.includes('With Evaluator Comments')).url, 'blob:chrome-extension://fixture/commented');
    assert.equal(downloads.find(item => item.filename.includes('/102 -')).url, unsigned(102));
    assert.ok(inspections.some(({ tabId, args }) => tabId > 20 && args[2]));
    assert.equal(removed.length, 3);

    failAnswerExpansion = true;
    const unexpanded = await send({ action: 'download', ids: ['101'], includeComments: true });
    assert.equal(unexpanded.results[0].status, 'queued');
    assert.equal(unexpanded.results[0].commentIssue, 'incomplete');
    assert.equal(unexpanded.results[0].commentCount, 1);
    assert.equal(downloads.at(-1).url, 'blob:chrome-extension://fixture/commented');
    failAnswerExpansion = false;

    const openedBefore = discoveries.length;
    pages.set(2, { ...reviewWithPanels, closedAnswers: 0 });
    const preloaded = await send({ action: 'download', ids: ['101'], includeComments: true });
    assert.equal(preloaded.results[0].commentCount, 1);
    assert.equal(discoveries.length, openedBefore, 'Already rendered feedback should use the current review');

    failMerge = true;
    const failed = await send({ action: 'download', ids: ['101'], includeComments: true });
    assert.equal(failed.results[0].status, 'queued');
    assert.equal(failed.results[0].commentIssue, 'appendFailed');
    assert.equal(failed.results[0].commentCount, 0);
    assert.equal(downloads.at(-1).url, unsigned(101));
    assert.doesNotMatch(downloads.at(-1).filename, /With Evaluator Comments/);
    failMerge = false;

    pages.set(3, { ...makePage(102, unsigned(102)), comments: [], marks, totalScore });
    const marksOnly = await send({ action: 'download', ids: ['102'], includeComments: true });
    assert.equal(marksOnly.results[0].status, 'queued');
    assert.equal(marksOnly.results[0].marksIncluded, true);
    assert.equal(marksOnly.results[0].commentCount, 0);
    assert.match(downloads.at(-1).filename, /With Marks\.pdf$/);

    rejectBlobDownload = true;
    const rejected = await send({ action: 'download', ids: ['101'], includeComments: true });
    assert.equal(rejected.results[0].commentIssue, 'appendFailed');
    assert.equal(downloads.at(-1).url, unsigned(101));
    assert.equal(messages.at(-1).action, 'release');
    rejectBlobDownload = false;

    const questions = [{ label: 'Question 1(b)', blocks: [{ text: 'Use the figure.' }, { image: 'https://example.test/figure.png' }] }];
    pages.set(2, { ...reviewWithPanels, questions, incompleteQuestions: false });
    const questionDownload = await send({ action: 'download', ids: ['101'], includeQuestions: true });
    assert.equal(questionDownload.results[0].questionCount, 1);
    assert.equal(questionDownload.results[0].missingQuestionImages, 1);
    assert.ok(!('questions' in questionDownload.results[0]));
    assert.deepEqual(messages.at(-1).questions, questions);
    assert.deepEqual(messages.at(-1).comments, []);
    assert.match(downloads.at(-1).filename, /With Questions\.pdf$/);

    failFeedbackInspection = true;
    const unread = await send({ action: 'download', ids: ['101'], includeComments: true });
    assert.equal(unread.results[0].status, 'queued');
    assert.equal(unread.results[0].commentIssue, 'incomplete');
    assert.equal(unread.results[0].commentCount, 0);
    assert.equal(downloads.at(-1).url, unsigned(101));
  } finally {
    delete globalThis.chrome;
  }
});

test('appends pages after the original pages and paginates long comments', async () => {
  const original = await PDFDocument.create();
  original.addPage([400, 500]).drawText('Original first page');
  original.addPage([500, 400]).drawText('Original second page');
  const bytes = await original.save();
  const comments = [{ label: 'Question 4(a)(ii)', text: 'Show your calculation.' }];
  const updated = await PDFDocument.load(await appendEvaluatorComments(bytes, comments));
  assert.equal(updated.getPageCount(), 3);
  assert.deepEqual(updated.getPages().slice(0, 2).map(page => page.getSize()), [
    { width: 400, height: 500 }, { width: 500, height: 400 }
  ]);
  const scored = await PDFDocument.load(await appendEvaluatorComments(bytes, [], {
    marks: [{ label: 'Question 4(a)(ii)', score: '2.5 / 3' }], totalScore: '2.5 / 3'
  }));
  assert.equal(scored.getPageCount(), 3);
  const long = [{ label: 'Question 4(a)(ii)', text: 'Show your calculation.\n'.repeat(100) }];
  const paginated = await PDFDocument.load(await appendEvaluatorComments(bytes, long));
  assert.ok(paginated.getPageCount() > 3);
});

test('appends questions and available images after the scan and feedback, and counts failed images', async () => {
  const original = await PDFDocument.create();
  original.addPage([400, 500]).drawText('Original scan');
  const pixels = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB9sAAAAASUVORK5CYII=', 'base64'
  );
  const files = [];
  const { bytes, missingQuestionImages } = await appendReviewMaterials(await original.save(), {
    comments: [{ label: 'Question 1', text: 'Good work.' }],
    questions: [
      { label: 'Question 1', blocks: [{ text: 'Identify the symbol.' }, { image: 'diagram.png' }] },
      { label: 'Question 1(a)', blocks: [{ image: 'missing.png', alt: 'An example' }, { text: 'Explain your answer.' }] }
    ],
    loadImage: async name => {
      files.push(name);
      if (name === 'missing.png') throw new Error('Image missing');
      return new Blob([pixels], { type: 'image/png' });
    }
  });
  const pages = (await PDFDocument.load(bytes)).getPages();
  assert.equal(missingQuestionImages, 1);
  assert.deepEqual(files, ['diagram.png', 'missing.png']);
  assert.equal(pages.length, 3);
  assert.deepEqual(pages[0].getSize(), { width: 400, height: 500 });
  assert.equal(pages[1].node.Resources().lookup(PDFName.of('XObject')).keys().length, 0);
  assert.equal(pages[2].node.Resources().lookup(PDFName.of('XObject')).keys().length, 1);
});
