import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { getCatalogRowsByTags, type CatalogItemData } from './catalogStore.js';
import type { InvoiceRenderContext } from './erpInvoice.js';

export const INVOICE_HSN = '7113';

const FONT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../fonts');
const REGULAR_FONT = path.join(FONT_DIR, 'Roboto-Regular.ttf');
const BOLD_FONT = path.join(FONT_DIR, 'Roboto-Bold.ttf');

export type InvoiceSession = {
  id?: string;
  amount?: string | number | null;
  itemsAmount?: string | number | null;
  items_amount?: string | number | null;
  shippingAmount?: string | number | null;
  shipping_amount?: string | number | null;
  customerName?: string | null;
  customerMobile?: string | null;
  customerEmail?: string | null;
  erpBillNumber?: string | null;
  erpBillId?: string | null;
  createdAt?: Date | string | null;
  shippingMethodName?: string | null;
  shipping_method_name?: string | null;
  shippingEta?: string | null;
  shipping_eta?: string | null;
  shippingAddress?: unknown;
  shipping_address?: unknown;
  paymentPayload?: unknown;
  tagNumber?: string | null;
};

function firstPositive(...values: unknown[]) {
  for (const value of values) {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
}

export function lineQty(item: Record<string, unknown>) {
  const qty = Number(item.quantity ?? item.qty ?? item.pcs ?? 1);
  return Number.isFinite(qty) && qty > 0 ? qty : 1;
}

export function lineAmount(item: Record<string, unknown>) {
  if (item.item_total != null && item.item_total !== '') {
    const discounted = Number(item.item_total);
    if (Number.isFinite(discounted)) return Math.max(0, discounted);
  }
  const qty = lineQty(item);
  const total = firstPositive(
    item.item_total,
    item.itemTotal,
    item.mrp,
    item.net_amount,
    item.netAmount,
    item.line_total,
    item.total_amount,
    item.display_price,
    item.displayPrice,
    item.price,
    item.sale_price,
    item.salePrice,
    item.amount,
  );
  if (total) return total;
  const unit = firstPositive(item.rate, item.unit_price, item.unitPrice);
  return unit * qty;
}

function escapeHtml(value: unknown) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function invoiceBillNo(session: {
  id?: string;
  erpBillNumber?: string | null;
  erpBillId?: string | null;
}) {
  return String(
    session.erpBillNumber ||
      (session.id ? session.id.slice(0, 8).toUpperCase() : '') ||
      'INVOICE',
  );
}

export function invoiceDateLabel(session: { createdAt?: Date | string | null }) {
  const raw = session.createdAt ? new Date(session.createdAt) : new Date();
  const d = Number.isNaN(raw.getTime()) ? new Date() : raw;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).formatToParts(d);
  const day = parts.find((p) => p.type === 'day')?.value || '';
  let month = parts.find((p) => p.type === 'month')?.value || '';
  if (/^sept/i.test(month)) month = 'Sep';
  const year = parts.find((p) => p.type === 'year')?.value || '';
  return `${day}-${month}-${year}`;
}

function numberToWords(num: number) {
  if (!num) return 'Zero Only';
  const a = ['', 'One ', 'Two ', 'Three ', 'Four ', 'Five ', 'Six ', 'Seven ', 'Eight ', 'Nine ', 'Ten ', 'Eleven ', 'Twelve ', 'Thirteen ', 'Fourteen ', 'Fifteen ', 'Sixteen ', 'Seventeen ', 'Eighteen ', 'Nineteen '];
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const inWords = (n: number): string => {
    if (n < 20) return a[n];
    if (n < 100) return b[Math.floor(n / 10)] + (n % 10 !== 0 ? ' ' + a[n % 10] : ' ');
    if (n < 1000) return a[Math.floor(n / 100)] + 'Hundred ' + (n % 100 !== 0 ? 'and ' + inWords(n % 100) : '');
    return '';
  };
  let result = '';
  let value = Math.round(num);
  if (value >= 10000000) {
    result += inWords(Math.floor(value / 10000000)) + 'Crore ';
    value %= 10000000;
  }
  if (value >= 100000) {
    result += inWords(Math.floor(value / 100000)) + 'Lakh ';
    value %= 100000;
  }
  if (value >= 1000) {
    result += inWords(Math.floor(value / 1000)) + 'Thousand ';
    value %= 1000;
  }
  if (value > 0) result += inWords(value);
  return `${result.trim()} Only`;
}

function rupee(n: number, useRsFallback = false) {
  const symbol = useRsFallback ? 'Rs. ' : '₹';
  return `${symbol}${Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

export function publicApiBase() {
  return String(
    process.env.PUBLIC_API_BASE_URL ||
      process.env.NEXT_PUBLIC_API_URL ||
      'https://anaghajewellers.com',
  ).replace(/\/+$/, '');
}

export function websiteInvoicePdfUrl(session: { id?: string; erpBillId?: string | null }) {
  const id = String(session.id || session.erpBillId || '').trim();
  if (!id) return '#';
  return `${publicApiBase()}/api/site/invoice/${encodeURIComponent(id)}`;
}

export function promoDiscountFromSession(session: {
  paymentPayload?: unknown;
}): number {
  const payload =
    session.paymentPayload && typeof session.paymentPayload === 'object'
      ? (session.paymentPayload as { promo?: { discount?: unknown } })
      : {};
  const discount = Number(payload.promo?.discount);
  return Number.isFinite(discount) && discount > 0 ? discount : 0;
}

export function invoiceItemsFromSession(session: {
  tagNumber?: string | null;
  amount?: string | number | null;
  paymentPayload?: unknown;
}): Record<string, unknown>[] {
  const payload =
    session.paymentPayload && typeof session.paymentPayload === 'object'
      ? (session.paymentPayload as Record<string, unknown>)
      : {};
  if (Array.isArray(payload.items) && payload.items.length) {
    return payload.items.filter((row) => row && typeof row === 'object') as Record<
      string,
      unknown
    >[];
  }

  const tags = String(session.tagNumber || '')
    .split('|')
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean);
  const names = Array.isArray(payload.item_names)
    ? payload.item_names.map((n) => String(n || '').trim())
    : [];
  const total = Number(session.amount) || 0;
  const each = tags.length ? total / tags.length : total;
  if (!tags.length) {
    return [{ name: 'Jewellery Item', quantity: 1, display_price: total }];
  }
  return tags.map((tag, i) => ({
    name: names[i] || 'Jewellery Item',
    tag_number: tag,
    quantity: 1,
    display_price: each,
  }));
}

export async function enrichInvoiceItems(items: Record<string, unknown>[]) {
  const tags = items
    .map((item) => String(item.tag_number || item.tagNumber || '').trim().toUpperCase())
    .filter(Boolean);
  if (!tags.length) return items;
  try {
    const rows = await getCatalogRowsByTags(tags);
    const byTag = new Map(rows.map((row) => [row.tagNumber.toUpperCase(), row]));
    return items.map((item) => {
      const tag = String(item.tag_number || item.tagNumber || '').trim().toUpperCase();
      const row = tag ? byTag.get(tag) : null;
      const data = (row?.data && typeof row.data === 'object' ? row.data : {}) as CatalogItemData;
      const name =
        String(item.product_name || item.name || '').trim() ||
        String(data.name || data.article || '').trim() ||
        'Jewellery Item';
      return {
        ...item,
        name,
        product_name: name,
        tag_number: tag || item.tag_number,
        purity: item.purity || data.purity || row?.purity || '',
        hsn: item.hsn || INVOICE_HSN,
        net_weight: item.net_weight ?? data.net_weight,
        gross_weight: item.gross_weight ?? data.gross_weight,
        metal_type: item.metal_type || data.metal_type || row?.metalType,
      };
    });
  } catch (err) {
    console.error('[invoice] catalog enrich failed', err);
    return items;
  }
}

function profileText(profile: Record<string, unknown>, key: string) {
  return String(profile?.[key] ?? '').trim();
}

function documentTitle(_profile: Record<string, unknown>) {
  return 'SALES INVOICE';
}

function itemName(item: Record<string, unknown>) {
  return String(item.product_name || item.name || item.description || 'N/A').trim() || 'N/A';
}

function itemTagLine(item: Record<string, unknown>, profile: Record<string, unknown>) {
  const showTag = profile.show_tag_number_on_bill !== false;
  const tag = String(item.tag_number || item.tagNumber || '').trim();
  const purity = String(item.purity || '').trim();
  return [showTag && tag && tag !== 'CUSTOM' ? tag : '', purity].filter(Boolean).join(' ');
}

function formatAddress(raw: unknown) {
  if (!raw || typeof raw !== 'object') return '';
  const addr = Array.isArray(raw)
    ? ((raw.find((row) => row && typeof row === 'object' && (row as { isDefault?: boolean }).isDefault) ||
        raw[0] ||
        {}) as Record<string, unknown>)
    : (raw as Record<string, unknown>);
  const pick = (...keys: string[]) => {
    for (const key of keys) {
      const value = addr[key];
      if (value != null && String(value).trim()) return String(value).trim();
    }
    return '';
  };
  return [
    pick('addressLine', 'address_line'),
    pick('street'),
    [pick('locality'), pick('landmark')].filter(Boolean).join(', '),
    [pick('city'), pick('state'), pick('pincode', 'pin')].filter(Boolean).join(', '),
  ]
    .filter(Boolean)
    .join('\n');
}

function billCustomer(bill: Record<string, unknown> | null) {
  const customer =
    bill?.customers && typeof bill.customers === 'object'
      ? (bill.customers as Record<string, unknown>)
      : {};
  return customer;
}

function resolveInvoiceModel(
  session: InvoiceSession,
  items: Record<string, unknown>[],
  ctx?: InvoiceRenderContext | null,
) {
  const profile = ctx?.profile || {};
  const bill = ctx?.bill || null;
  const customer = billCustomer(bill);
  const lineItems = items;
  const billNo = String(bill?.bill_number || invoiceBillNo(session));
  const dateSource = bill?.bill_date || bill?.created_at || session.createdAt;
  const date = invoiceDateLabel({ createdAt: dateSource as Date | string | null });
  const itemsTotal = lineItems.reduce((sum, item) => sum + lineAmount(item), 0);
  const shipping = firstPositive(session.shippingAmount, session.shipping_amount);
  const discount = bill ? Number(bill.discount_amount) || 0 : promoDiscountFromSession(session);
  const billTotal = Number(bill?.total_amount);
  const sessionTotal = Number(session.amount);
  const grandTotal = Number.isFinite(billTotal)
    ? billTotal
    : Number.isFinite(sessionTotal)
      ? sessionTotal
      : Math.max(0, itemsTotal - discount + shipping);
  const bankAmount = bill
    ? Number(bill.bank_amount) || 0
    : grandTotal;
  const cashAmount = bill ? Number(bill.cash_amount) || 0 : 0;
  const received = cashAmount + bankAmount;
  const paymentMode = bankAmount > 0 && cashAmount > 0 ? 'Cash/Bank' : bankAmount > 0 ? 'Bank' : cashAmount > 0 ? 'Cash' : 'Bank';
  const pcsTotal = lineItems.reduce((sum, item) => sum + lineQty(item), 0);
  return {
    profile,
    billNo,
    date,
    title: documentTitle(profile),
    storeName: (profileText(profile, 'store_name') || 'ANAGHA JEWELLERS').toUpperCase(),
    tagline: profileText(profile, 'tagline'),
    address: profileText(profile, 'address'),
    phone: [profileText(profile, 'phone'), profileText(profile, 'cell')].filter(Boolean).join(', '),
    gstin: profileText(profile, 'gstin') || profileText(profile, 'gst_no'),
    stateCode: profileText(profile, 'state_code'),
    footer: profileText(profile, 'footer_text'),
    bankDetails: profileText(profile, 'bank_details'),
    termsNote: profileText(profile, 'terms_footer_note'),
    termsPolicies: profileText(profile, 'terms_policies'),
    logoUrl: profile.show_logo_on_bill ? profileText(profile, 'logo_url') : '',
    logoPath: profile.show_logo_on_bill ? profileText(profile, 'logo_path') : '',
    customerName: String(session.customerName || customer.name || 'Walk-in Customer'),
    customerMobile: String(session.customerMobile || customer.mobile || ''),
    customerEmail: String(session.customerEmail || customer.email || ''),
    customerAddress: String(formatAddress(session.shippingAddress || session.shipping_address) || customer.address || ''),
    lineItems,
    itemsTotal,
    shipping: bill ? 0 : shipping,
    discount,
    grandTotal,
    bankAmount,
    cashAmount,
    received: received || grandTotal,
    paymentMode,
    pcsTotal,
  };
}

export function buildInvoiceHtml(
  session: InvoiceSession,
  items: Record<string, unknown>[],
  ctx?: InvoiceRenderContext | null,
) {
  const model = resolveInvoiceModel(session, items, ctx);
  const pdfLink = websiteInvoicePdfUrl(session);
  const cell = 'border:1px solid #000;padding:4px 6px;font-size:12px;color:#000;';
  const th = `${cell}font-weight:700;text-align:center;`;

  const itemsHtml = model.lineItems
    .map((item) => {
      const amount = rupee(lineAmount(item));
      const name = escapeHtml(itemName(item).toUpperCase());
      const tagLine = escapeHtml(itemTagLine(item, model.profile));
      return `
      <tr>
        <td style="${cell}vertical-align:top;">
          <div style="font-weight:700;text-transform:uppercase;">${name}</div>
          ${tagLine ? `<div style="font-size:10px;font-weight:500;">${tagLine}</div>` : ''}
        </td>
        <td style="${cell}text-align:center;">${lineQty(item)}</td>
        <td style="${cell}text-align:center;">${escapeHtml(item.hsn || INVOICE_HSN)}</td>
        <td style="${cell}text-align:right;">${amount}</td>
        <td style="${cell}text-align:right;">${amount}</td>
      </tr>`;
    })
    .join('');

  const summaryRows = [
    ['Gross Amount', rupee(model.itemsTotal), true],
    model.discount ? ['Discount', `-${rupee(model.discount)}`, false] : null,
    model.shipping ? ['Shipping', rupee(model.shipping), false] : null,
    ['NET PAYABLE', rupee(model.grandTotal), true],
    model.cashAmount ? ['Cash', rupee(model.cashAmount), false] : null,
    ['Bank / UPI', rupee(model.bankAmount || model.grandTotal), false],
    ['Total Received', rupee(model.received), true],
  ].filter(Boolean) as Array<[string, string, boolean]>;

  return `
    <div style="font-family:Arial,Helvetica,'Segoe UI',sans-serif;background:#fff;padding:16px;color:#000;">
      <div style="max-width:800px;margin:0 auto;background:#fff;">
        ${
          model.logoUrl
            ? `<div style="text-align:center;margin-bottom:8px;"><img src="${escapeHtml(model.logoUrl)}" alt="Logo" style="max-height:72px;max-width:100%;" /></div>`
            : ''
        }
        <div style="border:1px solid #000;font-size:12px;font-weight:500;">
          <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #000;padding:4px 6px;">
            <div style="font-size:16px;font-weight:700;text-transform:uppercase;letter-spacing:0.4px;">${escapeHtml(model.title)}</div>
            <div style="font-size:11px;">${escapeHtml(model.billNo)} &nbsp; Date : ${escapeHtml(model.date)}</div>
          </div>
          <div style="display:grid;grid-template-columns:1fr auto;gap:16px;padding:6px;font-size:11px;line-height:1.5;">
            <div>
              <div style="font-size:13px;font-weight:700;text-transform:uppercase;">${escapeHtml(model.storeName)}</div>
              ${model.tagline ? `<div>${escapeHtml(model.tagline)}</div>` : ''}
              ${model.address ? `<div style="white-space:pre-wrap;">${escapeHtml(model.address)}</div>` : ''}
              ${model.phone ? `<div>Phone Number : ${escapeHtml(model.phone)}</div>` : ''}
              ${model.gstin ? `<div>GSTIN : ${escapeHtml(model.gstin)}</div>` : ''}
              ${model.stateCode ? `<div>State Code : ${escapeHtml(model.stateCode)}</div>` : ''}
            </div>
            <div>
              <div>CUSTOMER DETAILS:</div>
              <div style="text-transform:uppercase;font-weight:700;">${escapeHtml(model.customerName)}</div>
              ${model.customerAddress ? `<div style="white-space:pre-wrap;">${escapeHtml(model.customerAddress)}</div>` : ''}
              ${model.customerMobile ? `<div>Phone Number : ${escapeHtml(model.customerMobile)}</div>` : ''}
              ${model.customerEmail ? `<div>Email : ${escapeHtml(model.customerEmail)}</div>` : ''}
            </div>
          </div>
          <table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">
            <thead>
              <tr>
                <th style="${th}text-align:left;width:45%;">DESCRIPTION</th>
                <th style="${th}width:8%;">PCS</th>
                <th style="${th}width:10%;">HSN</th>
                <th style="${th}width:17%;">Rate</th>
                <th style="${th}width:20%;">Amount</th>
              </tr>
            </thead>
            <tbody>
              ${itemsHtml}
              <tr>
                <td style="${cell}font-weight:700;">TOTAL</td>
                <td style="${cell}text-align:center;font-weight:700;">${model.pcsTotal}</td>
                <td style="${cell}"></td>
                <td style="${cell}"></td>
                <td style="${cell}text-align:right;font-weight:700;">${rupee(model.itemsTotal)}</td>
              </tr>
            </tbody>
          </table>
          <div style="display:flex;">
            <div style="flex:1;padding:8px;font-size:11px;border-right:1px solid #000;">
              <div style="font-weight:700;margin-bottom:4px;">AMOUNT IN WORDS</div>
              <div>Rupees ${escapeHtml(numberToWords(model.grandTotal))}</div>
              <div style="padding-top:16px;">Payment Mode : ${escapeHtml(model.paymentMode)}</div>
            </div>
            <div style="width:36%;min-width:180px;font-size:11px;">
              ${summaryRows
                .map(
                  ([label, value, bold], i) => `
                <div style="display:flex;justify-content:space-between;padding:3px 8px;font-weight:${bold ? 700 : 500};${i ? 'border-top:1px solid #000;' : ''}">
                  <span>${escapeHtml(label)}</span><span>${escapeHtml(value)}</span>
                </div>`,
                )
                .join('')}
            </div>
          </div>
          <div style="display:flex;border-top:1px solid #000;">
            <div style="flex:1;padding:3px 8px;border-right:1px solid #000;"></div>
            <div style="width:36%;min-width:180px;padding:3px 8px;font-size:10px;">ChqNo :</div>
          </div>
          <div style="display:flex;padding:12px 8px 8px;gap:16px;font-size:11px;">
            ${
              model.bankDetails
                ? `<div style="flex:0 1 auto;max-width:50%;"><div style="font-weight:bold;margin-bottom:4px;">OUR BANK DETAILS</div><div style="white-space:pre-wrap;line-height:1.5;">${escapeHtml(model.bankDetails)}</div></div>`
                : ''
            }
            ${
              model.termsNote
                ? `<div style="flex:1;margin-left:auto;max-width:50%;font-size:10px;line-height:1.5;white-space:pre-wrap;text-align:right;">${escapeHtml(model.termsNote)}</div>`
                : ''
            }
          </div>
          ${
            model.footer
              ? `<div style="text-align:center;padding:8px;font-size:12px;font-weight:700;border-top:1px solid #000;">${escapeHtml(model.footer)}</div>`
              : ''
          }
        </div>
        <div style="text-align:center;margin-top:24px;">
          <a href="${pdfLink}" style="display:inline-block;background-color:#8B4513;color:#ffffff;text-decoration:none;padding:12px 24px;font-size:14px;font-weight:bold;border-radius:4px;">
            Download PDF — ${escapeHtml(model.title === 'SALES INVOICE' ? 'Sales Invoice' : 'Bill')}
          </a>
        </div>
      </div>
    </div>
  `;
}

async function fetchLogoBuffer(url: string, localPath?: string) {
  if (localPath && fs.existsSync(localPath)) {
    try {
      return fs.readFileSync(localPath);
    } catch {
      // Fall through to the public logo URL.
    }
  }
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length ? buf : null;
  } catch {
    return null;
  }
}

function registerInvoiceFonts(doc: PDFKit.PDFDocument) {
  if (fs.existsSync(REGULAR_FONT) && fs.existsSync(BOLD_FONT)) {
    doc.registerFont('Invoice', REGULAR_FONT);
    doc.registerFont('Invoice-Bold', BOLD_FONT);
    return { regular: 'Invoice', bold: 'Invoice-Bold' };
  }
  return { regular: 'Helvetica', bold: 'Helvetica-Bold' };
}

export async function renderInvoicePdf(
  session: InvoiceSession,
  items: Record<string, unknown>[],
  ctx?: InvoiceRenderContext | null,
): Promise<Buffer> {
  const model = resolveInvoiceModel(session, items, ctx);
  const logo = await fetchLogoBuffer(model.logoUrl, model.logoPath);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 30 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const fonts = registerInvoiceFonts(doc);
    const useRsFallback = fonts.regular === 'Helvetica';
    const fmt = (n: number) => rupee(n, useRsFallback);
    const left = 30;
    const right = 565;
    const boxWidth = right - left;
    let y = 30;

    if (logo) {
      try {
        doc.image(logo, left, y, { fit: [boxWidth, 70], align: 'center' });
        y += 78;
      } catch {
        // Skip a logo the PDF engine cannot decode.
      }
    }

    const boxStartY = y;
    doc.font(fonts.bold).fontSize(14).fillColor('#000').text(model.title, 36, y + 6);
    doc
      .font(fonts.regular)
      .fontSize(9)
      .text(`${model.billNo}    Date : ${model.date}`, 300, y + 8, { align: 'right', width: 259 });
    y += 28;
    doc.moveTo(left, y).lineTo(right, y).stroke('#000');

    const addressTop = y + 6;
    const shopWidth = 300;
    doc.font(fonts.bold).fontSize(12).text(model.storeName, 36, addressTop, { width: shopWidth });
    let shopY = addressTop + 14;
    doc.font(fonts.regular).fontSize(9);
    if (model.tagline) {
      doc.text(model.tagline, 36, shopY, { width: shopWidth });
      shopY += 11;
    }
    if (model.address) {
      const h = doc.heightOfString(model.address, { width: shopWidth });
      doc.text(model.address, 36, shopY, { width: shopWidth });
      shopY += h + 2;
    }
    if (model.phone) {
      doc.text(`Phone Number : ${model.phone}`, 36, shopY, { width: shopWidth });
      shopY += 11;
    }
    if (model.gstin) {
      doc.text(`GSTIN : ${model.gstin}`, 36, shopY, { width: shopWidth });
      shopY += 11;
    }
    if (model.stateCode) {
      doc.text(`State Code : ${model.stateCode}`, 36, shopY, { width: shopWidth });
      shopY += 11;
    }

    const custX = 360;
    const custW = 199;
    let custY = addressTop;
    doc.font(fonts.regular).fontSize(9).text('CUSTOMER DETAILS:', custX, custY, { width: custW });
    custY += 11;
    doc.font(fonts.bold).text(model.customerName.toUpperCase(), custX, custY, { width: custW });
    custY += 11;
    doc.font(fonts.regular);
    if (model.customerAddress) {
      const h = doc.heightOfString(model.customerAddress, { width: custW });
      doc.text(model.customerAddress, custX, custY, { width: custW });
      custY += h + 2;
    }
    if (model.customerMobile) {
      doc.text(`Phone Number : ${model.customerMobile}`, custX, custY, { width: custW });
      custY += 11;
    }
    if (model.customerEmail) {
      doc.text(`Email : ${model.customerEmail}`, custX, custY, { width: custW });
      custY += 11;
    }

    y = Math.max(shopY, custY) + 6;
    doc.moveTo(left, y).lineTo(right, y).stroke('#000');

    const cols = {
      desc: 36,
      descW: 208,
      pcs: 250,
      pcsW: 50,
      hsn: 300,
      hsnW: 50,
      rate: 350,
      rateW: 94,
      amount: 450,
      amountW: 109,
      vLines: [250, 300, 350, 450],
    };
    const tableHeaderY = y;
    doc.font(fonts.bold).fontSize(9);
    doc.text('DESCRIPTION', cols.desc, y + 6, { width: cols.descW - 6 });
    doc.text('PCS', cols.pcs, y + 6, { width: cols.pcsW, align: 'center' });
    doc.text('HSN', cols.hsn, y + 6, { width: cols.hsnW, align: 'center' });
    doc.text('Rate', cols.rate, y + 6, { width: cols.rateW, align: 'right' });
    doc.text('Amount', cols.amount, y + 6, { width: cols.amountW, align: 'right' });
    y += 22;
    doc.moveTo(left, y).lineTo(right, y).stroke('#000');

    for (const item of model.lineItems) {
      const name = itemName(item).toUpperCase();
      const tagLine = itemTagLine(item, model.profile);
      const desc = tagLine ? `${name}\n${tagLine}` : name;
      const descH = Math.max(22, doc.heightOfString(desc, { width: cols.descW - 6 }) + 8);
      if (y + descH > 760) {
        doc.addPage();
        y = 40;
      }
      doc.font(fonts.bold).fontSize(9).text(name, cols.desc, y + 5, { width: cols.descW - 6 });
      if (tagLine) {
        doc.font(fonts.regular).fontSize(8).text(tagLine, cols.desc, y + 16, { width: cols.descW - 6 });
      }
      const amount = fmt(lineAmount(item));
      doc.font(fonts.regular).fontSize(9);
      doc.text(String(lineQty(item)), cols.pcs, y + 5, { width: cols.pcsW, align: 'center' });
      doc.text(String(item.hsn || INVOICE_HSN), cols.hsn, y + 5, { width: cols.hsnW, align: 'center' });
      doc.text(amount, cols.rate, y + 5, { width: cols.rateW, align: 'right' });
      doc.text(amount, cols.amount, y + 5, { width: cols.amountW, align: 'right' });
      y += descH;
      doc.moveTo(left, y).lineTo(right, y).stroke('#000');
    }

    doc.font(fonts.bold).fontSize(9);
    doc.text('TOTAL', cols.desc, y + 5, { width: cols.descW - 6 });
    doc.text(String(model.pcsTotal), cols.pcs, y + 5, { width: cols.pcsW, align: 'center' });
    doc.text(fmt(model.itemsTotal), cols.amount, y + 5, { width: cols.amountW, align: 'right' });
    y += 22;
    doc.moveTo(left, y).lineTo(right, y).stroke('#000');
    cols.vLines.forEach((x) => {
      doc.moveTo(x, tableHeaderY).lineTo(x, y).stroke('#000');
    });

    const summaryRows: Array<{ label: string; value: string; bold?: boolean }> = [
      { label: 'Gross Amount', value: fmt(model.itemsTotal), bold: true },
    ];
    if (model.discount) summaryRows.push({ label: 'Discount', value: `-${fmt(model.discount)}` });
    if (model.shipping) summaryRows.push({ label: 'Shipping', value: fmt(model.shipping) });
    summaryRows.push({ label: 'NET PAYABLE', value: fmt(model.grandTotal), bold: true });
    if (model.cashAmount) summaryRows.push({ label: 'Cash', value: fmt(model.cashAmount) });
    summaryRows.push({ label: 'Bank / UPI', value: fmt(model.bankAmount || model.grandTotal) });
    summaryRows.push({ label: 'Total Received', value: fmt(model.received), bold: true });

    const summarySplitX = 372;
    const summaryRowH = 14;
    const summaryHeight = Math.max(80, summaryRows.length * summaryRowH + 8);
    doc.font(fonts.bold).fontSize(9).text('AMOUNT IN WORDS', 36, y + 6);
    doc.font(fonts.regular).fontSize(9).text(`Rupees ${numberToWords(model.grandTotal)}`, 36, y + 18, {
      width: summarySplitX - 46,
    });
    doc.font(fonts.regular).fontSize(9).text(`Payment Mode : ${model.paymentMode}`, 36, y + summaryHeight - 16, {
      width: summarySplitX - 46,
    });
    doc.moveTo(summarySplitX, y).lineTo(summarySplitX, y + summaryHeight).stroke('#000');
    let summaryY = y + 2;
    summaryRows.forEach((row, i) => {
      if (i > 0) doc.moveTo(summarySplitX, summaryY).lineTo(right, summaryY).stroke('#000');
      doc.font(row.bold ? fonts.bold : fonts.regular).fontSize(9);
      doc.text(row.label, summarySplitX + 6, summaryY + 2, { width: 110 });
      doc.text(row.value, 480, summaryY + 2, { width: 79, align: 'right' });
      summaryY += summaryRowH;
    });
    y += summaryHeight;
    doc.moveTo(left, y).lineTo(right, y).stroke('#000');

    doc.moveTo(summarySplitX, y).lineTo(summarySplitX, y + 16).stroke('#000');
    doc.font(fonts.regular).fontSize(9).text('ChqNo :', summarySplitX + 6, y + 3);
    y += 16;
    doc.moveTo(left, y).lineTo(right, y).stroke('#000');

    y += 12;
    if (model.bankDetails) {
      doc.font(fonts.bold).fontSize(9).text('OUR BANK DETAILS', 36, y);
      doc.font(fonts.regular).fontSize(9).text(model.bankDetails, 36, y + 12, { width: 250 });
    }
    if (model.termsNote) {
      doc.font(fonts.regular).fontSize(8).text(model.termsNote, 300, y + (model.bankDetails ? 12 : 0), {
        width: 259,
        align: 'right',
      });
    }
    y += Math.max(model.bankDetails ? 48 : 0, model.termsNote ? 36 : 0) + 8;

    if (model.footer) {
      doc.font(fonts.bold).fontSize(10).text(model.footer, 36, y + 5, { width: 503, align: 'center' });
      y += 22;
    }

    doc.lineWidth(1).rect(left, boxStartY, boxWidth, y + 5 - boxStartY).stroke('#000');

    if (model.termsPolicies) {
      doc.addPage({ size: 'A4', margin: 40 });
      doc.font(fonts.bold).fontSize(12).text('Terms & Conditions', 40, 48, { width: 515, align: 'center' });
      doc.font(fonts.regular).fontSize(9).fillColor('#222').text(model.termsPolicies, 40, 76, {
        width: 515,
        lineGap: 3,
      });
    }

    doc.end();
  });
}
