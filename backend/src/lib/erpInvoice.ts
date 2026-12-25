import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getContactInfo } from './contactInfo.js';
import { getContent } from './content.js';

const LOGO_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../assets/brand_logo.png');

export type InvoiceRenderContext = {
  bill: Record<string, unknown> | null;
  profile: Record<string, unknown>;
  isGoldStore: boolean;
};

function publicSiteBase() {
  return String(process.env.PUBLIC_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
}

function shopAddress(contact: { addresses?: string[]; address1?: string; address2?: string }) {
  const raw =
    (Array.isArray(contact.addresses) && contact.addresses.find((row) => String(row || '').trim())) ||
    [contact.address1, contact.address2].filter(Boolean).join('\n') ||
    'Beside LIC Building,\nApsara Road, Rajagopalachari St,\nGovernor Peta, VIJAYAWADA - 520002\nAndhra Pradesh';
  return String(raw)
    .replace(/^Anagha Jewellers\s*/i, '')
    .trim();
}

function termsFromPolicies(config: unknown) {
  const sections =
    config && typeof config === 'object' && Array.isArray((config as { termsConditions?: unknown }).termsConditions)
      ? ((config as { termsConditions: Array<{ title?: string; body?: string }> }).termsConditions)
      : [];
  return sections
    .map((section) => [String(section.title || '').trim(), String(section.body || '').trim()].filter(Boolean).join('\n'))
    .filter(Boolean)
    .join('\n\n');
}

/** Website invoice uses the ERP tax-invoice layout with Anagha store and order details. */
export async function loadInvoiceRenderContext(_session?: {
  id?: string;
  erpBillId?: string | null;
  erp_bill_id?: string | null;
}): Promise<InvoiceRenderContext> {
  const contact = await getContactInfo();
  const policies = await getContent('policies', { termsConditions: [] }).catch(() => ({ termsConditions: [] }));
  const address = shopAddress(contact);
  return {
    bill: null,
    isGoldStore: false,
    profile: {
      store_name: 'Anagha Jewellers',
      tagline: '',
      logo_url: `${publicSiteBase()}/images/brand_logo.png`,
      logo_path: LOGO_PATH,
      show_logo_on_bill: true,
      show_item_images_on_bill: false,
      show_tag_number_on_bill: true,
      address,
      phone: contact.phone || '+919988225888',
      cell: '',
      gstin: '',
      gst_no: '',
      use_sales_invoice: true,
      state_code: /andhra/i.test(address) ? 'Andhra Pradesh' : '',
      footer_text: 'PREMIUM 92.5 SILVER JEWELLERY',
      bank_details: '',
      terms_footer_note: 'E&O.E :: For Terms & Conditions SEE Overleaf.',
      terms_policies: termsFromPolicies(policies),
    },
  };
}
