export const UNCATEGORIZED_EXPENSE_CATEGORY = 'Uncategorized';
export const CREDIT_CARD_PAYMENT_CATEGORY = 'Credit Card Payment';
export const DEFAULT_EXPENSE_CATEGORIES = [
  'Income',
  'Investment',
  'Dating',
  CREDIT_CARD_PAYMENT_CATEGORY,
];

// Match complete BCA bill-payment categories, including older saved labels.
const CARD_OR_PAYLATER = '(?:credit card|kartu kredit|paylater)(?: bca)?';
const CARD_AND_PAYLATER =
  '(?:credit card|kartu kredit)\\s*(?:&|/|and|dan)\\s*paylater(?: bca)?';
const BCA_REPAYMENT_CATEGORIES = [
  new RegExp(`^${CARD_AND_PAYLATER}$`, 'i'),
  new RegExp(`^(?:${CARD_OR_PAYLATER}|${CARD_AND_PAYLATER}) (?:bill )?payment$`, 'i'),
  new RegExp(`^(?:pembayaran(?: tagihan)?|tagihan) (?:${CARD_OR_PAYLATER}|${CARD_AND_PAYLATER})$`, 'i'),
];

export function isCreditCardPaymentCategory(category: unknown): boolean {
  return (
    typeof category === 'string' &&
    category.trim().toLowerCase() === CREDIT_CARD_PAYMENT_CATEGORY.toLowerCase()
  );
}

export function isBcaRepaymentCategory(category: unknown, bank: unknown): boolean {
  if (bank !== 'BCA' || typeof category !== 'string') return false;
  const label = category
    .trim()
    .replace(/^(?:category|kategori)\s+/i, '')
    .replace(/\s+(?:category|kategori)$/i, '');
  return BCA_REPAYMENT_CATEGORIES.some(pattern => pattern.test(label));
}

export function normalizeExpenseCategory(value: unknown): string {
  if (typeof value !== 'string') {
    return UNCATEGORIZED_EXPENSE_CATEGORY;
  }

  const category = value.trim();
  return category || UNCATEGORIZED_EXPENSE_CATEGORY;
}

export function buildExpenseCategoryOptions(savedCategories: unknown[]): string[] {
  const options = new Set<string>();

  for (const category of DEFAULT_EXPENSE_CATEGORIES) {
    options.add(normalizeExpenseCategory(category));
  }

  for (const category of savedCategories) {
    const normalized = normalizeExpenseCategory(category);

    if (normalized !== UNCATEGORIZED_EXPENSE_CATEGORY) {
      options.add(normalized);
    }
  }

  options.add(UNCATEGORIZED_EXPENSE_CATEGORY);

  return Array.from(options);
}
