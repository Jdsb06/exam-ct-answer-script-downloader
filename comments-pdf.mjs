import { PageSizes, PDFDocument, rgb, StandardFonts } from './vendor/pdf-lib.mjs';

const [width, height] = PageSizes.A4;
const margin = 52;
const contentWidth = width - margin * 2;
const bodySize = 11;
const lineHeight = 17;
const bodyColor = rgb(0.09, 0.14, 0.12);
const headingColor = rgb(0.05, 0.32, 0.24);

function* wrapText(text, measure) {
  const segmenter = new Intl.Segmenter();
  for (const paragraph of text.replace(/\r\n?/g, '\n').split('\n')) {
    let line = '';
    for (const word of paragraph.trim().split(/\s+/)) {
      const joined = line ? `${line} ${word}` : word;
      if (measure(joined) <= contentWidth) {
        line = joined;
        continue;
      }
      if (line) yield line;
      line = '';
      if (measure(word) <= contentWidth) {
        line = word;
        continue;
      }
      for (const { segment } of segmenter.segment(word)) {
        if (line && measure(line + segment) > contentWidth) {
          yield line;
          line = '';
        }
        line += segment;
      }
    }
    yield line;
  }
}

export async function appendEvaluatorComments(source, comments, options) {
  const { bytes } = await appendReviewMaterials(source, { ...options, comments });
  return bytes;
}

export async function appendReviewMaterials(source, {
  comments = [], marks = [], totalScore, questions = [], loadImage
} = {}) {
  const pdf = await PDFDocument.load(source, { updateMetadata: false });
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const encodable = new Set(regular.getCharacterSet());
  const canDrawText = text => [...text].every(character => encodable.has(character.codePointAt(0)));
  let measureContext;

  function lineWidth(line) {
    if (canDrawText(line)) return regular.widthOfTextAtSize(line, bodySize);
    measureContext ??= new OffscreenCanvas(1, 1).getContext('2d');
    measureContext.font = `${bodySize}px Arial, sans-serif`;
    return measureContext.measureText(line).width;
  }

  let page;
  let y;
  let annexPage = 0;
  let title = marks.length || totalScore ? 'Marks and evaluator comments' : 'Evaluator comments';
  const images = new Map();
  let missingQuestionImages = 0;

  function startPage() {
    page = pdf.addPage(PageSizes.A4);
    page.drawText(annexPage ? `${title} (continued)` : title, {
      x: margin, y: height - margin - 22, size: 23, font: bold, color: headingColor
    });
    page.drawLine({
      start: { x: margin, y: height - margin - 35 }, end: { x: width - margin, y: height - margin - 35 },
      thickness: 0.7, color: rgb(0.63, 0.72, 0.68)
    });
    page.drawText(`${title} / ${++annexPage}`, {
      x: margin, y: 35, size: 9, font: regular, color: headingColor
    });
    y = height - margin - 60;
    if (annexPage === 1 && totalScore && title !== 'Exam questions') {
      page.drawText(`Overall marks  ${totalScore}`, { x: margin, y, size: 13, font: bold, color: bodyColor });
      y -= 28;
    }
  }

  function drawLabel(label, score, continued = false) {
    page.drawText(continued ? `${label} (continued)` : label, {
      x: margin, y, size: 12, font: bold, color: headingColor
    });
    if (score) {
      const text = `Marks  ${score}`;
      page.drawText(text, {
        x: width - margin - regular.widthOfTextAtSize(text, bodySize), y, size: bodySize, font: regular, color: bodyColor
      });
    }
    y -= 21;
  }

  async function drawLine(line) {
    if (!line) return;
    if (canDrawText(line)) {
      page.drawText(line, { x: margin, y, size: bodySize, font: regular, color: bodyColor });
      return;
    }

    // Use browser font fallback for characters outside the PDF standard font.
    const scale = 3;
    const canvas = new OffscreenCanvas(Math.ceil(contentWidth * scale), lineHeight * scale);
    const context = canvas.getContext('2d');
    context.scale(scale, scale);
    context.font = `${bodySize}px Arial, sans-serif`;
    context.fillStyle = '#17241f';
    const baseline = 12;
    context.fillText(line, 0, baseline, contentWidth);
    const image = await pdf.embedPng(await (await canvas.convertToBlob()).arrayBuffer());
    page.drawImage(image, { x: margin, y: y - (lineHeight - baseline), width: canvas.width / scale, height: lineHeight });
  }

  const groups = new Map();
  for (const { label, score } of marks) groups.set(label, { score, texts: [] });
  for (const { label, text } of comments) {
    if (!groups.has(label)) groups.set(label, { texts: [] });
    groups.get(label).texts.push(text);
  }

  if (!groups.size && totalScore) startPage();
  for (const [label, { score, texts }] of groups) {
    if (!page || y < margin + 21 + (texts.length ? lineHeight : 0)) startPage();
    drawLabel(label, score);
    for (const text of texts) {
      for (const line of wrapText(text, lineWidth)) {
        if (y < margin) {
          startPage();
          drawLabel(label, score, true);
        }
        await drawLine(line);
        y -= lineHeight;
      }
      y -= 8;
    }
    y -= 9;
  }

  if (questions.length) {
    title = 'Exam questions';
    annexPage = 0;
    startPage();

    // Fetch each distinct image once while retaining the original prompt order.
    for (const { blocks } of questions) {
      for (const { image } of blocks) {
        if (image && !images.has(image)) {
          images.set(image, embedQuestionImage(pdf, image, loadImage).catch(() => undefined));
        }
      }
    }

    function imageDimensions(image) {
      const scale = Math.min(1, contentWidth / image.width, (height - margin * 2 - 94) / image.height);
      return image.scale(scale);
    }

    for (const { label, blocks } of questions) {
      const firstImage = await images.get(blocks[0]?.image);
      const firstHeight = firstImage ? imageDimensions(firstImage).height : lineHeight;
      if (y < margin + 21 + firstHeight) startPage();
      drawLabel(label);

      for (const block of blocks) {
        const image = await images.get(block.image);
        if (image) {
          const dimensions = imageDimensions(image);
          if (y - dimensions.height < margin) {
            startPage();
            drawLabel(label, undefined, true);
          }
          page.drawImage(image, { x: margin, y: y - dimensions.height, ...dimensions });
          y -= dimensions.height + 12;
          continue;
        }

        let text = block.text;
        if (text === undefined) {
          missingQuestionImages++;
          text = block.alt ? `[Image unavailable: ${block.alt}]` : '[Question image unavailable]';
        }
        for (const line of wrapText(text, lineWidth)) {
          if (y < margin) {
            startPage();
            drawLabel(label, undefined, true);
          }
          await drawLine(line);
          y -= lineHeight;
        }
        y -= 5;
      }
      y -= 13;
    }
  }

  const bytes = await pdf.save({ updateFieldAppearances: false });
  return { bytes, missingQuestionImages };
}

async function embedQuestionImage(pdf, src, loadImage) {
  const blob = await loadImage(src);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return pdf.embedPng(bytes);
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return pdf.embedJpg(bytes);

  // Let the browser decode formats such as WebP, GIF and SVG, then save a still image.
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 3000 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(image.naturalWidth * scale)),
      Math.max(1, Math.round(image.naturalHeight * scale)));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return pdf.embedPng(await (await canvas.convertToBlob()).arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}
