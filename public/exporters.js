// Excel (.xlsx) and PDF writers that run inside BR One with no outside libraries, so exports work offline.
// buildXlsx(sheets) -> Uint8Array      renderAttendancePdf(model, opts) -> Uint8Array (browser only: it draws the pages on a canvas)

// ---------------------------------------------------------------- zip (stored, no compression)
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = u8 => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
const utf8 = s => new TextEncoder().encode(s);
function zipStore(files) {
  const chunks = [], central = []; let offset = 0;
  const u16 = n => [n & 255, (n >> 8) & 255], u32 = n => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  for (const f of files) {
    const name = utf8(f.name), data = f.data, crc = crc32(data);
    const local = new Uint8Array([0x50, 0x4b, 3, 4, ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)]);
    chunks.push(local, name, data);
    central.push(new Uint8Array([0x50, 0x4b, 1, 2, ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), name);
    offset += local.length + name.length + data.length;
  }
  const cdStart = offset; let cdSize = 0; for (const c of central) { chunks.push(c); cdSize += c.length; }
  chunks.push(new Uint8Array([0x50, 0x4b, 5, 6, 0, 0, 0, 0, ...u16(files.length), ...u16(files.length), ...u32(cdSize), ...u32(cdStart), 0, 0]));
  let total = 0; for (const c of chunks) total += c.length;
  const out = new Uint8Array(total); let p = 0; for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
}

// ---------------------------------------------------------------- xlsx
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
const colName = i => { let s = ""; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };

// style ids used by the sheets below
export const XS = { DEFAULT: 0, HEAD: 1, TITLE: 2, PRESENT: 3, ABSENT: 4, TEXT: 5, CENTER: 6, TOTAL: 7, NOTE: 8, WEEKDAY: 9, SUNDAY: 10 };
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="7"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="15"/><color rgb="FF5B2A86"/><name val="Calibri"/></font><font><i/><sz val="9"/><color rgb="FF666666"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF006100"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF9C0006"/><name val="Calibri"/></font></fonts>
<fills count="7"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF5B2A86"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFC6EFCE"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFC7CE"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEADCF5"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="11">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="5" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="6" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="1" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="4" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="4" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function sheetXml(sh) {
  const rows = sh.rows.map((row, r) => {
    const cells = row.map((cell, c) => {
      if (cell === null || cell === undefined) return "";
      const o = typeof cell === "object" ? cell : { v: cell };
      const ref = colName(c) + (r + 1), s = o.s ? ` s="${o.s}"` : "";
      if (o.v === "" || o.v === null || o.v === undefined) return o.s ? `<c r="${ref}"${s}/>` : "";
      if (typeof o.v === "number") return `<c r="${ref}"${s}><v>${o.v}</v></c>`;
      return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(o.v)}</t></is></c>`;
    }).join("");
    const h = sh.heights && sh.heights[r] ? ` ht="${sh.heights[r]}" customHeight="1"` : "";
    return `<row r="${r + 1}"${h}>${cells}</row>`;
  }).join("");
  const cols = sh.cols ? `<cols>${sh.cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "";
  const f = sh.freeze ? `<pane xSplit="${sh.freeze.col}" ySplit="${sh.freeze.row}" topLeftCell="${colName(sh.freeze.col)}${sh.freeze.row + 1}" activePane="bottomRight" state="frozen"/>` : "";
  const merges = sh.merges && sh.merges.length ? `<mergeCells count="${sh.merges.length}">${sh.merges.map(m => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0" showGridLines="0">${f}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/>${cols}<sheetData>${rows}</sheetData>${merges}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}

export function buildXlsx(sheets) {
  const names = sheets.map(s => esc(s.name).slice(0, 31));
  const files = [
    { name: "[Content_Types].xml", data: utf8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`) },
    { name: "_rels/.rels", data: utf8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`) },
    { name: "xl/workbook.xml", data: utf8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`) },
    { name: "xl/_rels/workbook.xml.rels", data: utf8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`) },
    { name: "xl/styles.xml", data: utf8(STYLES) },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: utf8(sheetXml(s)) })),
  ];
  return zipStore(files);
}

// ---------------------------------------------------------------- pdf (pages drawn on a canvas, stored as JPEG)
export function buildPdf(pages, wPt, hPt) {
  const parts = [], offsets = []; let len = 0;
  const push = u8 => { parts.push(u8); len += u8.length; };
  const text = s => push(new TextEncoder().encode(s));
  const obj = (n, body) => { offsets[n] = len; text(`${n} 0 obj\n${body}\nendobj\n`); };
  text("%PDF-1.4\n"); push(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 10]));
  const n = pages.length, first = 3;                     // objects: 1 catalog, 2 pages, then 3 per page (page, content, image)
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => `${first + i * 3} 0 R`).join(" ")}] >>`);
  pages.forEach((pg, i) => {
    const id = first + i * 3, content = `q ${wPt} 0 0 ${hPt} 0 0 cm /Im0 Do Q`;
    obj(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wPt} ${hPt}] /Resources << /XObject << /Im0 ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`);
    obj(id + 1, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    offsets[id + 2] = len;
    text(`${id + 2} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pg.w} /Height ${pg.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.jpeg.length} >>\nstream\n`);
    push(pg.jpeg); text("\nendstream\nendobj\n");
  });
  const total = first + n * 3, xref = len;
  text(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let i = 1; i < total; i++) text(String(offsets[i]).padStart(10, "0") + " 00000 n \n");
  text(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len); let p = 0; for (const c of parts) { out.set(c, p); p += c.length; }
  return out;
}

const FONT = '"Segoe UI", system-ui, -apple-system, "Noto Sans", "Noto Sans Malayalam", Roboto, Arial, sans-serif';
const PAGE_W = 842, PAGE_H = 595, SCALE = 2.4;           // A4 landscape in points, drawn at ~170 dpi

function wrapLines(ctx, text, maxW) {
  const out = [];
  for (const para of String(text || "").split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const t = line ? line + " " + word : word;
      if (ctx.measureText(t).width <= maxW) line = t;
      else { if (line) out.push(line); line = word; }
    }
    out.push(line);
  }
  return out.length ? out : [""];
}

// model: { company, title, subtitle, days:[{n}], rows:[{name, phone, cells:{n:'P'|'A'}, present, half, absent, worked, projects, notes}], generated }
export function renderAttendancePdf(model) {
  const cv = document.createElement("canvas"); cv.width = Math.round(PAGE_W * SCALE); cv.height = Math.round(PAGE_H * SCALE);
  const ctx = cv.getContext("2d");
  const M = 28, ROW = 17, HEAD = 30, TOP = 78, BOTTOM = PAGE_H - 34;
  const noW = 22, nameW = 124, phoneW = 74, totW = [36, 34, 36, 44], totalsW = totW.reduce((a, b) => a + b, 0);
  const dayW = Math.min(20, (PAGE_W - 2 * M - noW - nameW - phoneW - totalsW) / model.days.length);
  const tableW = noW + nameW + phoneW + dayW * model.days.length + totalsW;
  const perPage = Math.floor((BOTTOM - TOP - HEAD) / ROW);
  ctx.font = `8.5px ${FONT}`;
  // detail rows (projects and notes) need wrapping: measure first so we can paginate
  const dNameW = 130, dProjW = 220, dNoteW = PAGE_W - 2 * M - dNameW - dProjW;
  const detail = model.rows.filter(r => r.projects || r.notes).map(r => {
    ctx.font = `8.5px ${FONT}`;
    const p = wrapLines(ctx, r.projects, dProjW - 10), n = wrapLines(ctx, r.notes, dNoteW - 10), nm = wrapLines(ctx, r.name, dNameW - 10);
    return { r, p, n, nm, h: Math.max(p.length, n.length, nm.length) * 11 + 8 };
  });
  const pages = [];
  for (let i = 0; i < Math.max(1, model.rows.length); i += perPage) pages.push({ kind: "matrix", rows: model.rows.slice(i, i + perPage), start: i });
  for (let i = 0, cur = [], used = 0; i <= detail.length; i++) {
    const d = detail[i];
    if (d && used + d.h <= BOTTOM - TOP - 24) { cur.push(d); used += d.h; continue; }
    if (cur.length) pages.push({ kind: "detail", rows: cur }); cur = d ? [d] : []; used = d ? d.h : 0;
  }
  const out = [];
  pages.forEach((pg, pi) => {
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    ctx.textBaseline = "middle";
    // header
    ctx.fillStyle = "#5b2a86"; ctx.font = `bold 16px ${FONT}`; ctx.textAlign = "left"; ctx.fillText(model.company, M, 30);
    ctx.fillStyle = "#222"; ctx.font = `bold 12px ${FONT}`; ctx.fillText(model.title + (pg.kind === "detail" ? " – projects & notes" : ""), M, 50);
    ctx.fillStyle = "#666"; ctx.font = `9px ${FONT}`; ctx.fillText(model.subtitle, M, 65);
    ctx.fillStyle = "#5b2a86"; ctx.fillRect(M, 70, PAGE_W - 2 * M, 1.2);
    ctx.strokeStyle = "#bdbdbd"; ctx.lineWidth = 0.5;
    if (pg.kind === "matrix") {
      let x = M; const y0 = TOP;
      const cols = [["No", noW], ["Name", nameW], ["Phone", phoneW]];
      ctx.fillStyle = "#5b2a86"; ctx.fillRect(M, y0, tableW, HEAD);
      ctx.fillStyle = "#fff"; ctx.font = `bold 8.5px ${FONT}`; ctx.textAlign = "center";
      for (const [t, w] of cols) { ctx.fillText(t, x + w / 2, y0 + HEAD / 2); x += w; }
      model.days.forEach(d => { ctx.font = `bold 8.5px ${FONT}`; ctx.fillText(String(d.n), x + dayW / 2, y0 + HEAD / 2); x += dayW; });
      ["Present", "Half|day", "Absent", "Days|worked"].forEach((t, i) => { ctx.font = `bold 7.5px ${FONT}`; const ls = t.split("|"); ls.forEach((l, k) => ctx.fillText(l, x + totW[i] / 2, y0 + (ls.length === 1 ? HEAD / 2 : 10 + k * 11))); x += totW[i]; });
      pg.rows.forEach((r, ri) => {
        const y = y0 + HEAD + ri * ROW; let cx = M;
        if (ri % 2) { ctx.fillStyle = "#f7f4fb"; ctx.fillRect(M, y, tableW, ROW); }
        ctx.fillStyle = "#222"; ctx.font = `8.5px ${FONT}`; ctx.textAlign = "center"; ctx.fillText(String(pg.start + ri + 1), cx + noW / 2, y + ROW / 2); cx += noW;
        ctx.textAlign = "left"; ctx.font = `bold 8.5px ${FONT}`;
        let nm = r.name; while (ctx.measureText(nm).width > nameW - 8 && nm.length > 3) nm = nm.slice(0, -2); if (nm !== r.name) nm += "…";
        ctx.fillText(nm, cx + 4, y + ROW / 2); cx += nameW;
        ctx.font = `8px ${FONT}`; ctx.fillStyle = "#444"; ctx.fillText(r.phone || "", cx + 4, y + ROW / 2); cx += phoneW;
        ctx.textAlign = "center";
        model.days.forEach(d => {
          const v = r.cells[d.n];
          if (v === "P") { ctx.fillStyle = "#c6efce"; ctx.fillRect(cx, y, dayW, ROW); ctx.fillStyle = "#006100"; ctx.font = `bold 8.5px ${FONT}`; ctx.fillText("P", cx + dayW / 2, y + ROW / 2); }
          else if (v === "A") { ctx.fillStyle = "#ffc7ce"; ctx.fillRect(cx, y, dayW, ROW); ctx.fillStyle = "#9c0006"; ctx.font = `bold 8.5px ${FONT}`; ctx.fillText("A", cx + dayW / 2, y + ROW / 2); }
          cx += dayW;
        });
        ctx.fillStyle = "#222"; ctx.font = `bold 8.5px ${FONT}`;
        [r.present, r.half, r.absent, r.worked].forEach((v, i) => { ctx.fillText(String(v), cx + totW[i] / 2, y + ROW / 2); cx += totW[i]; });
      });
      // grid
      const yEnd = y0 + HEAD + pg.rows.length * ROW; ctx.strokeStyle = "#c9c9c9"; ctx.beginPath();
      for (let i = 0; i <= pg.rows.length; i++) { const y = y0 + HEAD + i * ROW; ctx.moveTo(M, y); ctx.lineTo(M + tableW, y); }
      let gx = M; const vs = [0, noW, nameW, phoneW]; for (const w of vs) { gx += w; ctx.moveTo(gx, y0); ctx.lineTo(gx, yEnd); }
      for (let i = 0; i < model.days.length; i++) { gx += dayW; ctx.moveTo(gx, y0 + HEAD); ctx.lineTo(gx, yEnd); }
      for (const w of totW) { gx += w; ctx.moveTo(gx, y0); ctx.lineTo(gx, yEnd); }
      ctx.moveTo(M, y0); ctx.lineTo(M, yEnd); ctx.stroke();
      ctx.textAlign = "left"; ctx.fillStyle = "#666"; ctx.font = `8px ${FONT}`;
      ctx.fillText("P = Present   A = Absent   Half day counts as 0.5 in “Days worked”.", M, yEnd + 14);
    } else {
      let y = TOP; const heads = [["Name", dNameW], ["Projects (days present)", dProjW], ["Notes", dNoteW]];
      ctx.fillStyle = "#5b2a86"; ctx.fillRect(M, y, PAGE_W - 2 * M, 20); ctx.fillStyle = "#fff"; ctx.font = `bold 9px ${FONT}`; ctx.textAlign = "left";
      let hx = M; for (const [t, w] of heads) { ctx.fillText(t, hx + 5, y + 10); hx += w; }
      y += 20;
      pg.rows.forEach((d, i) => {
        if (i % 2) { ctx.fillStyle = "#f7f4fb"; ctx.fillRect(M, y, PAGE_W - 2 * M, d.h); }
        ctx.fillStyle = "#222"; ctx.textAlign = "left";
        ctx.font = `bold 8.5px ${FONT}`; d.nm.forEach((l, k) => ctx.fillText(l, M + 5, y + 10 + k * 11));
        ctx.font = `8.5px ${FONT}`; d.p.forEach((l, k) => ctx.fillText(l, M + dNameW + 5, y + 10 + k * 11)); d.n.forEach((l, k) => ctx.fillText(l, M + dNameW + dProjW + 5, y + 10 + k * 11));
        ctx.strokeStyle = "#d4d4d4"; ctx.beginPath(); ctx.moveTo(M, y + d.h); ctx.lineTo(PAGE_W - M, y + d.h); ctx.stroke(); y += d.h;
      });
    }
    ctx.textAlign = "left"; ctx.fillStyle = "#888"; ctx.font = `8px ${FONT}`;
    ctx.fillText(model.generated, M, PAGE_H - 16); ctx.textAlign = "right"; ctx.fillText(`Page ${pi + 1} of ${pages.length}`, PAGE_W - M, PAGE_H - 16);
    const b64 = cv.toDataURL("image/jpeg", 0.92).split(",")[1], bin = atob(b64), jpeg = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) jpeg[i] = bin.charCodeAt(i);
    out.push({ jpeg, w: cv.width, h: cv.height });
  });
  return buildPdf(out, PAGE_W, PAGE_H);
}
