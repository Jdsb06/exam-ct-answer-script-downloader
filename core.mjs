const reviewPath = '/secure/tests/mr.jsp';
const codeTantraScanHost = 'ct-public-bucket.s3.ap-south-1.amazonaws.com';

function httpsUrl(value) {
  const url = URL.parse(value);
  return url?.protocol === 'https:' && !url.username && !url.password && !url.port ? url : null;
}

export function portalOrigin(value) {
  if (typeof value !== 'string') return null;
  const url = httpsUrl(value);
  if (!url || (url.hostname !== 'codetantra.com' && !url.hostname.endsWith('.codetantra.com'))) return null;
  return url.origin;
}

export function reviewLink(value, origin = portalOrigin(value)) {
  if (!origin || portalOrigin(value) !== origin) return null;
  const url = new URL(value);
  const id = url.searchParams.get('tsi');
  if (url.pathname !== reviewPath || !/^\d+$/.test(id ?? '')) return null;
  return { id, url: `${origin}${reviewPath}?tsi=${id}` };
}

export function examDetails(heading) {
  // A review heading appends the student's identity after the test number.
  const [paper] = heading.split(/\s*\[#\d+\]/, 1);
  const parts = paper.split('/').map(part => part.trim()).filter(Boolean);
  if (parts.length <= 1) return { course: '', title: parts[0] || '' };
  const term = parts.findIndex(part => /^(?:term|semester)\b/i.test(part));
  const hasCourseCode = /^[a-z]{2,8}[ .-]?\d{2,5}[a-z]?$/i.test(parts[0]);
  const courseLength = term > 0 ? term : hasCourseCode ? 2 : 1;
  return {
    course: parts.slice(0, courseLength).join(' — '),
    title: parts.slice(term > 0 ? term + 1 : courseLength).join(' / ')
  };
}

function signatureExpires(url) {
  const date = url.searchParams.get('X-Amz-Date');
  const seconds = Number(url.searchParams.get('X-Amz-Expires'));
  if (!url.searchParams.has('X-Amz-Signature') || !date) return Infinity;
  const parts = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(date);
  if (!parts || !Number.isFinite(seconds) || seconds <= 0) return 0;
  const [year, month, day, hour, minute, second] = parts.slice(1).map(Number);
  return Date.UTC(year, month - 1, day, hour, minute, second) + seconds * 1000;
}

export function scanSource(page, origin, id, now = Date.now()) {
  if (!page.viewer) return { status: 'unavailable' };

  const knownPath = url => {
    const pieces = url.pathname.split('/');
    return pieces.length === 7 && pieces[1] === 'dmi' && pieces[2] === 't-off'
      && /^\d+$/.test(pieces[3]) && pieces[4] === id && /^[\w-]+$/.test(pieces[5]);
  };

  for (const [values, explicit] of [[page.viewerPdfs, true], [page.loadedPdfs, false]]) {
    const files = new Map();
    for (const value of values) {
      const url = httpsUrl(value);
      if (!url || !/\.pdf$/i.test(url.pathname)) continue;
      const knownHost = url.hostname === codeTantraScanHost || url.origin === origin;
      if (!knownHost || (!knownPath(url) && !(explicit && url.origin === origin))) continue;
      const key = url.origin + url.pathname;
      const expires = signatureExpires(url);
      if (!files.has(key) || expires >= files.get(key).expires) files.set(key, { url: url.href, expires });
    }
    if (files.size > 1) return { status: 'ambiguous' };
    if (files.size === 1) {
      const { url, expires } = files.values().next().value;
      return expires <= now + 30_000 ? { status: 'expired' } : { status: 'ready', url };
    }
  }
  return { status: 'missing' };
}

function filenamePart(value, maxBytes) {
  const text = value.normalize('NFKC')
    .replace(/[^\p{L}\p{N} _().-]+/gu, ' ')
    .replace(/\s+/g, ' ').replace(/^[.\s]+|[.\s]+$/g, '');
  const encoder = new TextEncoder();
  let part = '';
  let bytes = 0;
  for (const character of text) {
    bytes += encoder.encode(character).length;
    if (bytes > maxBytes) break;
    part += character;
  }
  return part.trimEnd();
}

export function pdfFilename(title, id, course = '', { withComments = false, withMarks = false, withQuestions = false } = {}) {
  const coursePart = filenamePart(course, 96);
  const titlePart = filenamePart(title, coursePart ? 68 : 144);
  const filename = [coursePart, titlePart].filter(Boolean).join(' - ') || 'Test';
  const suffix = withComments ? ' - With Evaluator Comments' : withMarks ? ' - With Marks' : '';
  const questions = withQuestions ? (suffix ? ' and Questions' : ' - With Questions') : '';
  return `Exam CT Answer Scripts/${id} - ${filename} - Answer Script${suffix}${questions}.pdf`;
}
