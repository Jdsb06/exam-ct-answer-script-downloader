const statusText = document.querySelector('#status');
const picker = document.querySelector('#picker');
const list = document.querySelector('#papers');
const selectAll = document.querySelector('#all');
const count = document.querySelector('#count');
const refresh = document.querySelector('#refresh');
const check = document.querySelector('#check');
const download = document.querySelector('#download');
const comments = document.querySelector('#comments');
const questions = document.querySelector('#questions');

const labels = {
  listed: 'Result listed',
  ready: 'PDF available',
  unavailable: 'No released script',
  missing: 'The viewer did not expose a PDF',
  expired: 'PDF link expired. Try again.',
  ambiguous: 'More than one possible PDF',
  signIn: 'Sign in to Exam CT again',
  timeout: 'Review did not load. Try again.',
  failed: 'Could not open or download. Try again.',
  queued: 'Downloading…',
  complete: 'Downloaded',
  interrupted: 'Download interrupted. Try again.'
};

let entries = [];
let busy = false;
const selected = new Set();
const rows = new Map();

function updateControls() {
  picker.hidden = entries.length === 0;
  const available = entries.filter(entry => entry.status !== 'queued');
  selectAll.checked = available.length > 0 && selected.size === available.length;
  selectAll.indeterminate = selected.size > 0 && selected.size < available.length;
  selectAll.disabled = busy || available.length === 0;
  refresh.disabled = busy;
  check.disabled = busy || selected.size === 0;
  download.disabled = busy || selected.size === 0;
  comments.disabled = busy;
  questions.disabled = busy;
  count.textContent = `${selected.size} of ${entries.length} selected`;
  for (const entry of entries) {
    const input = rows.get(entry.id)?.input;
    if (!input) continue;
    input.checked = selected.has(entry.id);
    input.disabled = busy || entry.status === 'queued';
  }
}

function updateRow(entry) {
  const row = rows.get(entry.id);
  row.name.textContent = entry.course || entry.title || `Test #${entry.id}`;
  row.assessment.textContent = entry.course && entry.title !== entry.course ? entry.title : '';
  const pages = entry.pageCount ? `${entry.pageCount} ${entry.pageCount === 1 ? 'page' : 'pages'}` : '';
  const id = entry.course || entry.title ? `#${entry.id}` : '';
  const downloaded = ['queued', 'complete'].includes(entry.status);
  const marksStatus = downloaded && entry.marksIncluded ? 'Marks appended' : '';
  let commentStatus;
  let commentIssue;
  if (entry.commentCount !== undefined && downloaded) {
    commentStatus = entry.commentCount ? `${entry.commentCount} ${entry.commentCount === 1 ? 'comment' : 'comments'} appended`
      : entry.commentIssue ? (entry.marksIncluded || entry.questionCount ? '' : 'Original PDF') : 'No evaluator comments found';
    if (entry.commentIssue === 'incomplete') commentIssue = 'Some answers could not be read';
    if (entry.commentIssue === 'appendFailed') commentIssue = 'Could not append marks or comments';
  }
  let questionStatus;
  let questionIssue;
  let imageIssue;
  if (entry.questionCount !== undefined && downloaded) {
    questionStatus = entry.questionCount
      ? `${entry.questionCount} ${entry.questionCount === 1 ? 'question' : 'questions'} appended`
      : entry.questionIssue ? '' : 'No released questions found';
    if (entry.questionIssue === 'incomplete') questionIssue = 'Some questions could not be read';
    if (entry.questionIssue === 'appendFailed') questionIssue = 'Could not append questions';
    if (entry.missingQuestionImages) {
      const count = entry.missingQuestionImages;
      imageIssue = `${count} question ${count === 1 ? 'image unavailable' : 'images unavailable'}`;
    }
  }
  row.meta.textContent = [id, pages, labels[entry.status], marksStatus, commentStatus, commentIssue,
    questionStatus, questionIssue, imageIssue].filter(Boolean).join(' · ');
}

function render() {
  list.replaceChildren();
  rows.clear();
  for (const entry of entries) {
    const item = document.createElement('li');
    const label = document.createElement('label');
    label.className = 'paper';
    const input = document.createElement('input');
    input.type = 'checkbox';
    const span = document.createElement('span');
    const name = document.createElement('strong');
    const assessment = document.createElement('span');
    assessment.className = 'assessment';
    const meta = document.createElement('small');
    span.append(name, assessment, meta);
    label.append(input, span);
    item.append(label);
    list.append(item);
    rows.set(entry.id, { input, name, assessment, meta });
    input.addEventListener('change', () => {
      if (input.checked) selected.add(entry.id);
      else selected.delete(entry.id);
      updateControls();
    });
    updateRow(entry);
  }
  updateControls();
}

async function loadCatalogue() {
  busy = true;
  updateControls();
  statusText.textContent = 'Looking for your Exam CT results…';
  try {
    const response = await chrome.runtime.sendMessage({ action: 'catalogue' });
    if (response.error) throw new Error(response.error);
    const priorSelection = new Set(selected);
    const initial = entries.length === 0;
    entries = response.entries;
    selected.clear();
    for (const entry of entries) {
      if (priorSelection.has(entry.id) || (initial && entry.current)) selected.add(entry.id);
    }
    render();
    statusText.textContent = response.notice || 'Choose the papers you want to save.';
  } catch (error) {
    statusText.textContent = error.message;
  } finally {
    busy = false;
    updateControls();
  }
}

function setDownloadState(entry, state) {
  if (state !== 'complete' && state !== 'interrupted') return;
  entry.status = state;
  updateRow(entry);
  updateControls();
}

async function run(action) {
  busy = true;
  updateControls();
  statusText.textContent = action === 'download' ? 'Preparing selected downloads…' : 'Checking the selected results…';
  try {
    const response = await chrome.runtime.sendMessage({
      action, ids: [...selected], includeComments: comments.checked, includeQuestions: questions.checked
    });
    if (response.error) throw new Error(response.error);

    const byId = new Map(response.results.map(result => [result.id, result]));
    for (const entry of entries) {
      const result = byId.get(entry.id);
      if (!result) continue;
      entry.course = result.course || entry.course;
      entry.title = result.title || entry.title;
      entry.pageCount = result.pageCount || entry.pageCount;
      entry.status = result.status;
      entry.downloadId = result.downloadId;
      entry.commentCount = result.commentCount;
      entry.marksIncluded = result.marksIncluded;
      entry.commentIssue = result.commentIssue;
      entry.questionCount = result.questionCount;
      entry.questionIssue = result.questionIssue;
      entry.missingQuestionImages = result.missingQuestionImages;
      if (result.status === 'queued') selected.delete(entry.id);
      updateRow(entry);
    }

    const success = response.results.filter(result => result.status === (action === 'download' ? 'queued' : 'ready')).length;
    const failed = response.results.length - success + response.missing;
    const summary = action === 'download'
      ? `${success} ${success === 1 ? 'download' : 'downloads'} started`
      : `${success} ${success === 1 ? 'PDF' : 'PDFs'} available`;
    statusText.textContent = failed || response.results.some(result => result.commentIssue || result.questionIssue || result.missingQuestionImages)
      ? `${summary}. See the paper list for details.` : `${summary}.`;

    await Promise.all(entries.filter(entry => entry.status === 'queued').map(async entry => {
      const [item] = await chrome.downloads.search({ id: entry.downloadId });
      setDownloadState(entry, item?.state);
    }));
  } catch (error) {
    statusText.textContent = error.message;
  } finally {
    busy = false;
    updateControls();
  }
}

selectAll.addEventListener('change', () => {
  selected.clear();
  if (selectAll.checked) {
    for (const entry of entries) {
      if (entry.status !== 'queued') selected.add(entry.id);
    }
  }
  updateControls();
});
check.addEventListener('click', () => run('check'));
download.addEventListener('click', () => run('download'));
refresh.addEventListener('click', loadCatalogue);
chrome.downloads.onChanged.addListener(change => {
  const entry = entries.find(paper => paper.downloadId === change.id);
  if (entry) setDownloadState(entry, change.state?.current);
});
loadCatalogue();
