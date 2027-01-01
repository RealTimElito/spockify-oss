import path from 'node:path';
import PptxGenJS from 'pptxgenjs';
import { HEIGHT, WIDTH } from './spec.mjs';

const clean = value => String(value).replace(/^#/, '').toUpperCase();

function renderObject(pptx, slide, object, spec, specDir) {
  const b = object.box;
  const t = spec.theme;
  if (object.kind === 'text') {
    slide.addText(object.text, {
      ...b, objectName: object.id, fontFace: object.font ?? t.bodyFont,
      fontSize: object.size ?? 21, bold: Boolean(object.bold),
      color: clean(object.color ?? t.ink), margin: 0,
      breakLine: false, valign: object.valign ?? 'mid',
      align: object.align ?? 'left',
      transparency: 0,
    });
  } else if (object.kind === 'shape') {
    slide.addShape(pptx.ShapeType[object.shape], {
      ...b, objectName: object.id,
      rectRadius: object.shape === 'roundRect' ? 0.1 : undefined,
      fill: { color: clean(object.fill ?? t.accent) },
      line: { color: clean(object.line ?? object.fill ?? t.accent), width: object.lineWidth ?? 0 },
      radius: object.radius,
      transparency: object.transparency ?? 0,
    });
  } else if (object.kind === 'chart') {
    const decimalPlaces = Math.min(3, Math.max(0, ...object.series.flatMap(series => series.values.map(value => String(value).split('.')[1]?.length ?? 0))));
    slide.addChart(pptx.ChartType[object.chartType], structuredClone(object.series), {
      ...b, objectName: object.id, altText: object.altText ?? object.id,
      showLegend: object.series.length > 1, showTitle: false,
      showCatName: false, showSerName: false,
      showMarker: object.chartType === 'line',
      chartColors: [t.accent, t.accent2, '8EA6BF', '506B83'],
      showBorder: false, showLine: false,
      showValue: object.showValues ?? false,
      dataLabelFormatCode: decimalPlaces ? `0.${'0'.repeat(decimalPlaces)}` : '0',
      valAxisTitle: object.series[0]?.name,
      valAxisTitleFontFace: t.bodyFont, valAxisTitleFontSize: 10,
      valGridLine: { color: 'DCE5EC', width: 0.7 },
      catAxisLabelColor: t.muted, valAxisLabelColor: t.muted,
      catAxisLabelFontFace: t.bodyFont, valAxisLabelFontFace: t.bodyFont,
      catAxisLabelFontSize: 11, valAxisLabelFontSize: 11,
      legendFontFace: t.bodyFont, legendFontSize: 12,
      showCatName: false,
    });
  } else if (object.kind === 'table') {
    const rows = object.rows.map((row, index) => row.map(cell => ({ text: cell, options: index === 0
      ? { bold: true, color: 'FFFFFF', fill: { color: t.accent } }
      : { fill: { color: index % 2 ? 'FFFFFF' : t.background } } })));
    slide.addTable(rows, {
      ...b, objectName: object.id, border: { color: 'DCE5EC', pt: 0.5 },
      color: t.ink, fontFace: t.bodyFont, fontSize: object.fontSize ?? 15,
      fill: { color: 'FFFFFF' },
      rowH: b.h / object.rows.length,
      colW: object.columnWidths,
      margin: 0.12, valign: 'mid',
      autoFit: false,
      bold: false,
    });
  } else if (object.kind === 'diagram') {
    const nodes = new Map(object.nodes.map(node => [node.id, node]));
    for (const edge of object.edges) {
      const a = nodes.get(edge.from).box;
      const z = nodes.get(edge.to).box;
      const x1 = a.x + a.w;
      const y1 = a.y + a.h / 2;
      const x2 = z.x;
      const y2 = z.y + z.h / 2;
      if (x2 <= x1) throw new Error(`Diagram ${object.id} edge ${edge.from}→${edge.to} must go left to right`);
      slide.addShape(pptx.ShapeType.line, {
        x: x1, y: y1, w: x2 - x1, h: y2 - y1,
        objectName: `${object.id}-${edge.from}-${edge.to}`,
        line: { color: clean(object.edgeColor ?? t.accent), width: 2, endArrowType: 'triangle' },
      });
    }
    for (const node of object.nodes) {
      slide.addShape(pptx.ShapeType.roundRect, {
        ...node.box, objectName: `${object.id}-${node.id}-shape`,
        rectRadius: 0.08,
        fill: { color: clean(node.fill ?? t.background) },
        line: { color: clean(node.border ?? t.accent), width: 1.5 },
      });
      slide.addText(node.text, {
        ...node.box, objectName: `${object.id}-${node.id}-text`,
        margin: 0.13, align: 'center', valign: 'mid',
        fontFace: t.bodyFont, fontSize: node.size ?? 16,
        bold: true, color: clean(node.color ?? t.ink),
      });
    }
  } else if (object.kind === 'image') {
    slide.addImage({
      path: path.resolve(specDir, object.asset), ...b,
      objectName: object.id, altText: object.altText ?? object.id,
      sizingCrop: object.fit === 'crop' ? true : undefined,
    });
  }
}

export async function buildPresentation(spec, specDir, outputFile) {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = 'Spockify Studio';
  pptx.subject = spec.purpose;
  pptx.title = spec.title;
  pptx.lang = spec.language;
  pptx.theme = {
    headFontFace: spec.theme.headFont,
    bodyFontFace: spec.theme.bodyFont,
    lang: spec.language,
  };
  pptx.defineSlideMaster({
    title: 'STUDIO_BASE',
    background: { color: clean(spec.theme.background) },
    objects: [
      { rect: { x: 0.58, y: 7.12, w: 12.17, h: 0.012, line: { color: clean(spec.theme.accent), transparency: 55 } } },
      { text: { text: spec.title.toUpperCase(), options: { x: 0.6, y: 7.18, w: 7.5, h: 0.16, fontFace: spec.theme.bodyFont, fontSize: 7, color: clean(spec.theme.muted), margin: 0 } } },
    ],
    slideNumber: { x: 12.15, y: 7.16, w: 0.5, h: 0.2, color: clean(spec.theme.muted), fontSize: 8, align: 'right' },
  });
  for (const [index, item] of spec.slides.entries()) {
    const slide = pptx.addSlide({ masterName: 'STUDIO_BASE' });
    if (item.background) slide.background = { color: clean(item.background) };
    const isCover = item.layout === 'cover' || item.layout === 'closing' || item.layout === 'photo';
    if (!isCover) {
      if (item.section) slide.addText(item.section.toUpperCase(), {
        x: 0.62, y: 0.35, w: 8.6, h: 0.28, objectName: `${item.id}-section`,
        fontFace: spec.theme.bodyFont, fontSize: 10, charSpacing: 1.6,
        bold: true, color: clean(spec.theme.accent), margin: 0,
      });
      slide.addText(item.title, {
        x: 0.6, y: item.section ? 0.79 : 0.58, w: 12.1, h: 0.7, objectName: `${item.id}-title`,
        fontFace: spec.theme.headFont, fontSize: item.titleSize ?? 30,
        bold: true, color: clean(spec.theme.ink), margin: 0,
      });
    }
    for (const object of item.objects) renderObject(pptx, slide, object, spec, specDir);
    const sourceLabel = spec.language === 'sv' ? 'Källa' : 'Source';
    const notes = [item.notes, ...(item.sources ?? []).map(source => `${sourceLabel}: ${source}`)].filter(Boolean).join('\n\n');
    slide.addNotes(notes || `${spec.language === 'sv' ? 'Bild' : 'Slide'} ${index + 1}: ${item.purpose}`);
  }
  await pptx.writeFile({ fileName: outputFile, compression: true });
  return { slides: spec.slides.length, width: WIDTH, height: HEIGHT };
}
