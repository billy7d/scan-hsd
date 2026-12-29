// Kết xuất ảnh PNG "HOÁ ĐƠN TẠM TÍNH" rộng 400 × 3 (1200px) giống mẫu invoice_view.dart.

import { formatNumber } from './core/date_parser.ts';
import { invoiceSubtotal, invoiceTotal, type Invoice } from './core/invoice.ts';

export const SHOP_NAME = 'Đồ ăn dặm -  Trà Phương 🍼';
export const SHOP_PHONE = '0816 950 666';
export const INVOICE_WIDTH = 400;
const SCALE = 3;
const INK = '#111111';
const FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

function p2(n: number): string {
  return String(n).padStart(2, '0');
}

export function invoiceFileName(at: Date): string {
  return `hoadon_${at.getFullYear()}${p2(at.getMonth() + 1)}${p2(at.getDate())}_${p2(at.getHours())}${p2(at.getMinutes())}${p2(at.getSeconds())}.png`;
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const clean = text.trim();
  if (!clean) return [''];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
    } else {
      if (line) {
        lines.push(line);
        line = '';
      }
      if (ctx.measureText(word).width <= maxWidth) {
        line = word;
      } else {
        // Từ quá dài không có khoảng trắng → cắt theo ký tự.
        let chunk = '';
        for (const ch of word) {
          if (ctx.measureText(chunk + ch).width <= maxWidth) {
            chunk += ch;
          } else {
            if (chunk) lines.push(chunk);
            chunk = ch;
          }
        }
        line = chunk;
      }
    }
  }
  if (line) lines.push(line);
  return lines;
}

export function renderInvoiceCanvas(inv: Invoice): HTMLCanvasElement {
  const padX = 10;
  const padY = 20;
  const tableW = INVOICE_WIDTH - padX * 2;
  // Tỷ lệ cột khớp invoice_view.dart: [15, 4, 9, 10]
  const flex = [15, 4, 9, 10];
  const flexSum = flex.reduce((a, b) => a + b, 0);
  const colW = flex.map((f) => (tableW * f) / flexSum);
  const colX = [0];
  for (let i = 0; i < colW.length - 1; i++) colX.push(colX[i] + colW[i]);

  const cellPadX = 5;
  const cellPadY = 7;
  const lineH = 20;
  const bodyFont = `400 15px ${FONT_FAMILY}`;
  const headerFont = `700 15px ${FONT_FAMILY}`;

  const measure = document.createElement('canvas').getContext('2d')!;
  measure.font = bodyFont;

  const customerLines = wrapText(measure, inv.customer.trim(), INVOICE_WIDTH - padX * 2 - 92);

  interface LayoutRow {
    header: boolean;
    cells: string[][];
    height: number;
  }

  const layoutRows: LayoutRow[] = [];
  measure.font = headerFont;
  const headerCells = ['Sản phẩm', 'SL', 'Đơn giá', 'T.tiền'].map((label, i) =>
    wrapText(measure, label, colW[i] - cellPadX * 2),
  );
  const headerMaxLines = Math.max(...headerCells.map((c) => c.length));
  layoutRows.push({ header: true, cells: headerCells, height: headerMaxLines * lineH + cellPadY * 2 });

  measure.font = bodyFont;
  for (const item of inv.items) {
    const raw = [item.name, String(item.qty), formatNumber(item.price), formatNumber(item.price * item.qty)];
    const wrapped = raw.map((val, i) => wrapText(measure, val, colW[i] - cellPadX * 2));
    const maxLines = Math.max(...wrapped.map((c) => c.length));
    layoutRows.push({ header: false, cells: wrapped, height: maxLines * lineH + cellPadY * 2 });
  }

  const tableH = layoutRows.reduce((s, r) => s + r.height, 0);
  const customerH = Math.max(1, customerLines.length) * 21;

  // Tính tổng chiều cao trước khi tạo canvas thật để không bị cắt nét.
  const totalH =
    padY + // padding top
    28 + // shopName
    4 +
    23 + // shopPhone
    10 +
    1 + // divider
    10 +
    26 + // HOÁ ĐƠN TẠM TÍNH
    29 + // gap
    customerH +
    6 +
    tableH +
    10 +
    24 + // Tổng
    4 +
    21 + // Phí ship
    8 +
    1 + // divider
    8 +
    27 + // Tổng hoá đơn
    padY;

  const canvas = document.createElement('canvas');
  canvas.width = INVOICE_WIDTH * SCALE;
  canvas.height = Math.ceil(totalH) * SCALE;

  const ctx = canvas.getContext('2d')!;
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, INVOICE_WIDTH, Math.ceil(totalH));

  ctx.fillStyle = INK;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1;
  ctx.textBaseline = 'top';

  let y = padY;

  // Tên shop
  ctx.font = `italic 700 21px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.fillText(SHOP_NAME, INVOICE_WIDTH / 2, y + 2);
  y += 28 + 4;

  // Số điện thoại
  ctx.font = `400 17px ${FONT_FAMILY}`;
  ctx.fillText(SHOP_PHONE, INVOICE_WIDTH / 2, y + 2);
  y += 23 + 10;

  // Đường kẻ ngang
  ctx.fillRect(padX, y, INVOICE_WIDTH - padX * 2, 1);
  y += 1 + 10;

  // Tiêu đề
  ctx.font = `700 19px ${FONT_FAMILY}`;
  ctx.fillText('HOÁ ĐƠN TẠM TÍNH', INVOICE_WIDTH / 2, y + 2);
  y += 26 + 29;

  // Khách hàng
  ctx.textAlign = 'left';
  ctx.font = bodyFont;
  const labelText = 'Khách hàng: ';
  const labelW = ctx.measureText(labelText).width;
  ctx.fillText(labelText, padX, y + 1);
  ctx.font = `700 16px ${FONT_FAMILY}`;
  const nameWrapped = wrapText(ctx, inv.customer.trim(), INVOICE_WIDTH - padX * 2 - labelW);
  for (let i = 0; i < nameWrapped.length; i++) {
    ctx.fillText(nameWrapped[i], i === 0 ? padX + labelW : padX, y + i * 21);
  }
  y += customerH + 6;

  // Bảng viền nét liền
  const tableTop = y;
  ctx.strokeRect(padX + 0.5, tableTop + 0.5, tableW - 1, tableH - 1);

  for (let rIdx = 0; rIdx < layoutRows.length; rIdx++) {
    const row = layoutRows[rIdx];
    if (rIdx > 0) {
      ctx.fillRect(padX, y, tableW, 1);
    }
    ctx.font = row.header ? headerFont : bodyFont;
    for (let c = 0; c < 4; c++) {
      const lines = row.cells[c];
      const cellLeft = padX + colX[c];
      const align: CanvasTextAlign = c === 0 ? 'left' : c === 1 ? 'center' : 'right';
      ctx.textAlign = align;
      const drawX =
        align === 'left'
          ? cellLeft + cellPadX
          : align === 'center'
            ? cellLeft + colW[c] / 2
            : cellLeft + colW[c] - cellPadX;
      for (let li = 0; li < lines.length; li++) {
        ctx.fillText(lines[li], drawX, y + cellPadY + li * lineH + 2);
      }
    }
    y += row.height;
  }

  // Kẻ dọc giữa các cột
  for (let c = 1; c < 4; c++) {
    ctx.fillRect(padX + Math.round(colX[c]), tableTop, 1, tableH);
  }

  y += 10;

  // Tổng cộng
  const subtotal = invoiceSubtotal(inv);
  const grandTotal = invoiceTotal(inv);

  ctx.textAlign = 'left';
  ctx.font = `700 16px ${FONT_FAMILY}`;
  ctx.fillText('Tổng', padX, y + 2);
  ctx.textAlign = 'right';
  ctx.font = `700 17px ${FONT_FAMILY}`;
  ctx.fillText(`${formatNumber(subtotal)} đ`, INVOICE_WIDTH - padX, y + 1);
  y += 24 + 4;

  ctx.textAlign = 'left';
  ctx.font = bodyFont;
  ctx.fillText('Phí ship', padX, y + 2);
  ctx.textAlign = 'right';
  ctx.fillText(`${formatNumber(inv.shipFee)} đ`, INVOICE_WIDTH - padX, y + 2);
  y += 21 + 8;

  ctx.fillRect(padX, y, INVOICE_WIDTH - padX * 2, 1);
  y += 1 + 8;

  ctx.textAlign = 'left';
  ctx.font = `700 17px ${FONT_FAMILY}`;
  ctx.fillText('Tổng hoá đơn', padX, y + 2);
  ctx.textAlign = 'right';
  ctx.font = `800 19px ${FONT_FAMILY}`;
  ctx.fillText(`${formatNumber(grandTotal)} đ`, INVOICE_WIDTH - padX, y + 1);

  return canvas;
}

export async function canvasToPngFile(canvas: HTMLCanvasElement, at: Date): Promise<File> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Không tạo được ảnh PNG'))), 'image/png');
  });
  return new File([blob], invoiceFileName(at), { type: 'image/png' });
}

export async function shareOrDownloadInvoice(file: File): Promise<'shared' | 'downloaded' | 'cancelled'> {
  if (typeof navigator !== 'undefined' && typeof navigator.canShare === 'function') {
    try {
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Hoá đơn tạm tính' });
        return 'shared';
      }
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return 'cancelled';
      // Fallback sang tải xuống nếu share lỗi khác.
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return 'downloaded';
}
