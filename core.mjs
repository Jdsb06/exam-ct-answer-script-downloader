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

export function examTitle(heading, id) {
  const marker = heading.indexOf(`[#${id}]`);
  const prefix = marker >= 0 ? heading.slice(0, marker) : heading;
  const parts = prefix.split('/').map(part => part.trim()).filter(Boolean);
  const assessment = parts.at(-1);
  const course = parts[0];
  if (!assessment) return `Test #${id}`;
  if (parts.length === 1 || assessment.toLowerCase().includes(course.toLowerCase())) return assessment;
  return `${course} – ${assessment}`;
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

export function pdfFilename(title, id) {
  const name = title.normalize('NFKC')
    .replace(/[^\p{L}\p{N} _().-]+/gu, ' ')
    .replace(/\s+/g, ' ').replace(/^[.\s]+|[.\s]+$/g, '');
  const shortened = [...name].slice(0, 48).join('').trim();
  return `CodeTantra Answer Scripts/${id} - ${shortened || 'Test'} - Answer Script.pdf`;
}
