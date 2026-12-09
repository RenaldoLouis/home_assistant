import {
  DEFAULT_EXPENSE_CATEGORIES,
  buildExpenseCategoryOptions,
} from '../src/expenses/categories';

describe('expense categories', () => {
  it('offers Credit Card Payment alongside the other default editable categories', () => {
    expect(DEFAULT_EXPENSE_CATEGORIES).toEqual([
      'Income',
      'Investment',
      'Dating',
      'Credit Card Payment',
    ]);
  });

  it('combines saved categories with defaults and a fallback option', () => {
    expect(buildExpenseCategoryOptions(['Food & Beverage', 'Dating', ''])).toEqual([
      'Income',
      'Investment',
      'Dating',
      'Credit Card Payment',
      'Food & Beverage',
      'Uncategorized',
    ]);
  });
});
