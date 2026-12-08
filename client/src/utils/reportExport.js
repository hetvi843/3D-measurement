// ASC 3D Takeoff — report export helpers.
//
// Client-side export for the Reports module (no new backend). CSV is built from a column
// config; PDF rasterizes the on-screen report node via html2canvas → jsPDF (paginated);
// Print opens a clean, self-contained print window so the browser's print dialog produces a
// print-friendly layout without touching global CSS.

import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas';

export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const escapeCsv = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** columns: [{ header, value: (row) => any }] */
export function downloadCSV(filename, columns, rows) {
  const header = columns.map((c) => escapeCsv(c.header)).join(',');
  const body = rows.map((r) => columns.map((c) => escapeCsv(c.value(r))).join(',')).join('\n');
  const csv = `${header}\n${body}`;
  downloadBlob(filename, new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8;' }));
}

/** Rasterize a DOM node into a paginated A4 PDF. */
export async function downloadPDF(node, filename) {
  const canvas = await html2canvas(node, { scale: 2, backgroundColor: '#ffffff', useCORS: true });
  const imgData = canvas.toDataURL('image/png');
  const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const imgW = pageW;
  const imgH = (canvas.height * imgW) / canvas.width;

  let heightLeft = imgH;
  let position = 0;
  pdf.addImage(imgData, 'PNG', 0, position, imgW, imgH);
  heightLeft -= pageH;
  while (heightLeft > 0) {
    position -= pageH;
    pdf.addPage();
    pdf.addImage(imgData, 'PNG', 0, position, imgW, imgH);
    heightLeft -= pageH;
  }
  pdf.save(filename);
}

/** Open a clean print window with just the report content and print-friendly styles. */
export function printNode(node, title = 'Report') {
  const win = window.open('', '_blank', 'width=980,height=720');
  if (!win) return;
  win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title>
    <style>
      *{box-sizing:border-box}
      body{font-family:ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a;margin:0;padding:32px}
      h1{font-size:20px;margin:0 0 4px}
      .muted{color:#64748b;font-size:12px;margin:0 0 20px}
      .cards{display:flex;flex-wrap:wrap;gap:12px;margin:0 0 20px}
      .card{border:1px solid #e2e8f0;border-radius:8px;padding:10px 14px;min-width:130px}
      .card .l{font-size:11px;color:#64748b}
      .card .v{font-size:16px;font-weight:600;margin-top:2px}
      table{width:100%;border-collapse:collapse;font-size:12px}
      th,td{border:1px solid #e2e8f0;padding:6px 9px;text-align:left}
      th{background:#f8fafc;text-transform:uppercase;font-size:10px;letter-spacing:.04em;color:#475569}
      td.num,th.num{text-align:right}
      @media print{body{padding:0}}
    </style></head><body>${node.innerHTML}</body></html>`);
  win.document.close();
  win.focus();
  // Give the new document a beat to lay out before invoking print.
  setTimeout(() => {
    win.print();
  }, 350);
}
