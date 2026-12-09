/**
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { Linking, NativeModules } from 'react-native';
import { getAuth } from '@react-native-firebase/auth';
import {
  collection,
  updateDoc,
  deleteDoc,
} from '@react-native-firebase/firestore';
import App from '../App';
import { ToolExecutionHandlers } from '../src/services/JarvisToolExecutor';


jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

const mockUser = {
  uid: 'jarvis_user_id',
  email: 'jarvis@example.com',
  displayName: 'Jarvis Master',
  photoURL: null,
  isAnonymous: false,
};

let mockSignedIn = true;
const mockSignInAnonymously = jest.fn();
const mockSignInWithGoogle = jest.fn();
jest.mock('../src/auth/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
  useAuth: () => ({
    user: mockSignedIn ? mockUser : null,
    isLoading: false,
    error: null,
    signInWithGoogle: mockSignInWithGoogle,
    signInAnonymously: mockSignInAnonymously,
    signOut: jest.fn(),
    clearError: jest.fn(),
  }),
}));

const mockSetToolHandlers = jest.fn();
const mockStopSession = jest.fn();
const mockStartSession = jest.fn();
const mockSendTextMessage = jest.fn();
const mockCreateService = jest.fn();
const mockSetSystemInstruction = jest.fn();
jest.mock('../src/services/GeminiLiveService', () => ({
  GeminiLiveService: jest.fn().mockImplementation(() => {
    mockCreateService();
    return {
      on: jest.fn(() => jest.fn()),
      setToolHandlers: mockSetToolHandlers,
      setSystemInstruction: mockSetSystemInstruction,
      startSession: mockStartSession,
      stopSession: mockStopSession,
      sendTextMessage: mockSendTextMessage,
    };
  }),
  buildJarvisSystemInstruction: jest.fn(
    (ctx?: string) => `MOCK_INSTRUCTION: ${ctx || ''}`,
  ),
}));


interface DashboardProps {
  expenses: Array<{
    id: string;
    amount: number;
    merchant: string;
    category: string;
    bank: string;
    date: string;
    note?: string;
  }>;
  categoryOptions: string[];
  saveFailed: boolean;
  onRetrySave: () => void;
  onExpenseSave: (
    expenseId: string,
    edit: {
      amount: number;
      category: string;
      date: string;
      type?: 'expense' | 'income' | 'investment';
      note?: string;
    },
  ) => Promise<void>;
  onExpenseDelete?: (expenseId: string) => Promise<void>;
  onStartDailyReview?: () => void;
  onSignInRequest?: () => void;
}

const mockDashboardScreen = jest.fn((_props: DashboardProps) => null);
let mockSnapshotUpdate: (snapshot: {
  docs: Array<{ id: string; data: () => Record<string, unknown> }>;
}) => void;
const mockExpenseDocRef = {
  path: 'users/jarvis_user_id/expenses/expense-id-1',
};
let mockExpenseDocs: Array<{
  id: string;
  data: () => Record<string, unknown>;
}> = [];

jest.mock('react-native-haptic-feedback', () => ({
  trigger: jest.fn(),
}));

jest.mock('react-native-android-notification-listener', () => ({
  __esModule: true,
  default: {

    getPermissionStatus: jest.fn(() => Promise.resolve('authorized')),
    requestPermission: jest.fn(),
  },
}));

jest.mock('@react-native-firebase/firestore', () => ({
  getFirestore: jest.fn(() => ({ name: 'firestore' })),
  collection: jest.fn((...args) => ({ args })),
  onSnapshot: jest.fn((_ref, _options, onNext) => {
    mockSnapshotUpdate = onNext;
    onNext({ docs: mockExpenseDocs });
    return jest.fn();
  }),
  doc: jest.fn(() => mockExpenseDocRef),
  updateDoc: jest.fn(() => Promise.resolve()),
  deleteDoc: jest.fn(() => Promise.resolve()),
  serverTimestamp: jest.fn(() => 'SERVER_TIMESTAMP'),
}));

jest.mock('../src/screens/DashboardScreen', () => ({
  DashboardScreen: (props: DashboardProps) => mockDashboardScreen(props),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockExpenseDocs = [];
  mockUser.uid = 'jarvis_user_id';
  mockUser.isAnonymous = false;
  mockSignedIn = true;
});

test('renders correctly', async () => {
  await ReactTestRenderer.act(async () => {
    ReactTestRenderer.create(<App />);
    await Promise.resolve();
  });
});

test('retries pending notification captures when expense snapshots reconnect to the server', async () => {
  const queue = { getPendingNotificationExpenses: jest.fn(async () => []) };
  const previousQueue = NativeModules.NotificationManagerModule;
  const previousUser = getAuth().currentUser;
  NativeModules.NotificationManagerModule = queue;
  Object.assign(getAuth(), { currentUser: { uid: mockUser.uid } });
  const firestore = require('@react-native-firebase/firestore');
  firestore.onSnapshot.mockImplementationOnce(
    (_ref: unknown, _options: unknown, onNext: (snapshot: unknown) => void) => {
      mockSnapshotUpdate = onNext;
      onNext({ docs: [], metadata: { fromCache: true } });
      return jest.fn();
    },
  );
  let renderer: ReactTestRenderer.ReactTestRenderer | undefined;
  try {
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(<App />);
    });
    expect(queue.getPendingNotificationExpenses).not.toHaveBeenCalled();
    await ReactTestRenderer.act(async () => {
      mockSnapshotUpdate({
        docs: [],
        metadata: { fromCache: false },
      } as Parameters<typeof mockSnapshotUpdate>[0]);
    });
    expect(queue.getPendingNotificationExpenses).toHaveBeenCalledWith(mockUser.uid);
  } finally {
    await ReactTestRenderer.act(async () => {
      renderer?.unmount();
    });
    NativeModules.NotificationManagerModule = previousQueue;
    Object.assign(getAuth(), { currentUser: previousUser });
  }
});

test('guest mode signs in to Firebase instead of opening a shared unauthenticated folder', async () => {
  mockSignedIn = false;
  let renderer: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<App />);
    await Promise.resolve();
  });

  const guestButton = renderer!.root.findByProps({
    testID: 'guest-signin-button',
  });
  await ReactTestRenderer.act(async () => {
    await guestButton.props.onPress();
  });

  expect(mockSignInAnonymously).toHaveBeenCalledTimes(1);
  // Signed out, there is no Firebase user, so the rules would refuse any read.
  expect(collection).not.toHaveBeenCalled();
  expect(mockDashboardScreen).not.toHaveBeenCalled();
});

test('a guest upgrades to Google in place from the dashboard', async () => {
  mockUser.isAnonymous = true;
  await ReactTestRenderer.act(async () => {
    ReactTestRenderer.create(<App />);
    await Promise.resolve();
  });

  const latestProps = (
    mockDashboardScreen.mock.calls[
      mockDashboardScreen.mock.calls.length - 1
    ] as [DashboardProps]
  )[0];
  latestProps.onSignInRequest?.();

  expect(mockSignInWithGoogle).toHaveBeenCalledTimes(1);
});

test('saves amount and category corrections to the existing document', async () => {
  mockExpenseDocs = [
    {
      id: 'expense-id-1',
      data: () => ({
        id: 'incorrect-legacy-id',
        amount: 25000,
        category: 'Food',
        date: '2026-09-10T05:00:00.000Z',
      }),
    },
  ];
  await ReactTestRenderer.act(async () => {
    ReactTestRenderer.create(<App />);
    await Promise.resolve();
  });

  const latestCall = mockDashboardScreen.mock.calls[
    mockDashboardScreen.mock.calls.length - 1
  ] as [DashboardProps];
  const latestProps = latestCall[0];

  expect(latestProps.categoryOptions).toContain('Dating');
  expect(latestProps.categoryOptions).toContain('Income');

  await ReactTestRenderer.act(async () => {
    await latestProps.onExpenseSave('expense-id-1', {
      amount: 18000,
      category: 'Dating',
      date: '2026-09-10T05:00:00.000Z',
    });
  });

  expect(updateDoc).toHaveBeenCalledWith(mockExpenseDocRef, {
    category: 'Dating',
    amount: 18000,
    date: '2026-09-10T05:00:00.000Z',
    type: 'expense',
    originalAmount: 25000,
    originalCategory: 'Food',
    note: '',
    updatedAt: 'SERVER_TIMESTAMP',
    userId: 'jarvis_user_id',
    ledgerId: 'jarvis_user_id',
  });
});

test('parses and persists custom note on expenses', async () => {
  mockExpenseDocs = [
    {
      id: 'expense-id-1',
      data: () => ({
        amount: 50000,
        category: 'Food',
        date: '2026-09-10T05:00:00.000Z',
        note: 'Special dinner with family',
      }),
    },
  ];

  await ReactTestRenderer.act(async () => {
    ReactTestRenderer.create(<App />);
    await Promise.resolve();
  });

  const latestCall = mockDashboardScreen.mock.calls[
    mockDashboardScreen.mock.calls.length - 1
  ] as [DashboardProps];
  const latestProps = latestCall[0];

  expect(latestProps.expenses[0].note).toBe('Special dinner with family');

  await ReactTestRenderer.act(async () => {
    await latestProps.onExpenseSave('expense-id-1', {
      amount: 50000,
      category: 'Food',
      date: '2026-09-10T05:00:00.000Z',
      note: 'Updated dinner note',
    });
  });

  expect(updateDoc).toHaveBeenCalledWith(mockExpenseDocRef, {
    category: 'Food',
    amount: 50000,
    date: '2026-09-10T05:00:00.000Z',
    type: 'expense',
    originalAmount: 50000,
    originalCategory: 'Food',
    note: 'Updated dinner note',
    updatedAt: 'SERVER_TIMESTAMP',
    userId: 'jarvis_user_id',
    ledgerId: 'jarvis_user_id',
  });
});


test('passes Firestore timestamp expenses through to the dashboard list', async () => {
  mockExpenseDocs = [
    {
      id: 'expense-yesterday',
      data: () => ({
        amount: 250580,
        merchant: 'Food & Beverage',
        category: 'Food & Beverage',
        bank: 'BCA',
        createdAt: {
          seconds: 1788584400,
          nanoseconds: 0,
        },
      }),
    },
  ];

  await ReactTestRenderer.act(async () => {
    ReactTestRenderer.create(<App />);
    await Promise.resolve();
  });

  const latestCall = mockDashboardScreen.mock.calls[
    mockDashboardScreen.mock.calls.length - 1
  ] as [DashboardProps];
  const latestProps = latestCall[0];

  expect(latestProps.expenses).toEqual([
    expect.objectContaining({
      id: 'expense-yesterday',
      amount: 250580,
      merchant: 'Food & Beverage',
      category: 'Food & Beverage',
      bank: 'BCA',
    }),
  ]);
});

test('answers a requested local day and refreshes totals without restarting the voice service', async () => {
  mockExpenseDocs = [
    {
      id: 'one',
      data: () => ({
        amount: 25000,
        category: 'Food',
        date: new Date(2026, 8, 8, 12).toISOString(),
      }),
    },
  ];
  let renderer: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });
  const handlers: ToolExecutionHandlers =
    mockSetToolHandlers.mock.calls[
      mockSetToolHandlers.mock.calls.length - 1
    ][0];
  expect(await handlers.onGetDailyRecap?.({ date: '2026-09-08' })).toContain(
    '25.000',
  );
  expect(await handlers.onGetDailyRecap?.({ date: '2026-09-09' })).toContain(
    'IDR 0',
  );
  expect(await handlers.onGetDailyRecap?.({ date: '2026-02-30' })).toContain(
    'valid date',
  );
  expect(await handlers.onControlLight?.({ state: false })).toMatchObject({
    success: false,
  });
  await ReactTestRenderer.act(async () =>
    mockSnapshotUpdate({
      docs: [
        {
          id: 'one',
          data: () => ({
            amount: 18000,
            category: 'Dating',
            date: new Date(2026, 8, 8, 12).toISOString(),
          }),
        },
      ],
    }),
  );
  const updatedHandlers: ToolExecutionHandlers =
    mockSetToolHandlers.mock.calls[
      mockSetToolHandlers.mock.calls.length - 1
    ][0];
  expect(
    await updatedHandlers.onGetDailyRecap?.({ date: '2026-09-08' }),
  ).toContain('18.000');
  expect(mockCreateService).toHaveBeenCalledTimes(1);
  expect(mockStopSession).not.toHaveBeenCalled();
  await ReactTestRenderer.act(async () => renderer!.unmount());
});

test('answers a monthly recap for a requested month and rejects malformed months', async () => {
  mockExpenseDocs = [
    {
      id: 'sep',
      data: () => ({
        amount: 40000,
        category: 'Food',
        date: new Date(2026, 8, 8, 12).toISOString(),
      }),
    },
    {
      id: 'aug',
      data: () => ({
        amount: 10000,
        category: 'Food',
        date: new Date(2026, 7, 20, 12).toISOString(),
      }),
    },
  ];
  let renderer: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });
  const handlers: ToolExecutionHandlers =
    mockSetToolHandlers.mock.calls[
      mockSetToolHandlers.mock.calls.length - 1
    ][0];
  expect(await handlers.onGetMonthlyRecap?.({ month: '2026-09' })).toMatchObject(
    {
      month: '2026-09',
      totalSpent: 40000,
      comparison: { previousTotal: 10000, changePercent: 300 },
      highestDay: { date: '2026-09-08', total: 40000 },
    },
  );
  expect(await handlers.onGetMonthlyRecap?.({ month: '2026-9' })).toEqual({
    error: 'Please use a valid month in YYYY-MM format.',
  });
  await ReactTestRenderer.act(async () => renderer!.unmount());
});

test('voice expense changes target the signed-in account after an account switch', async () => {
  const firestore = jest.requireMock('@react-native-firebase/firestore');
  // Neither account's first snapshot has arrived yet (e.g. slow network).
  firestore.onSnapshot
    .mockImplementationOnce(() => jest.fn())
    .mockImplementationOnce(() => jest.fn());
  let renderer: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });

  mockUser.uid = 'second_user';
  await ReactTestRenderer.act(async () => renderer!.update(<App />));
  const handlers: ToolExecutionHandlers =
    mockSetToolHandlers.mock.calls[
      mockSetToolHandlers.mock.calls.length - 1
    ][0];
  firestore.collection.mockClear();
  await handlers.onDeleteExpense?.({ expense_id: 'expense-1' });

  expect(firestore.collection).toHaveBeenCalledWith(
    { name: 'firestore' },
    'users',
    'second_user',
    'expenses',
  );
  await ReactTestRenderer.act(async () => renderer!.unmount());
});

test('keeps a rejected correction visible outside the editor and allows retry', async () => {
  mockExpenseDocs = [
    {
      id: 'one',
      data: () => ({
        amount: 25000,
        category: 'Food',
        date: new Date(2026, 8, 8, 12).toISOString(),
      }),
    },
  ];
  let renderer: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });
  const dashboard = () =>
    mockDashboardScreen.mock.calls[
      mockDashboardScreen.mock.calls.length - 1
    ][0];
  jest.mocked(updateDoc).mockRejectedValueOnce(new Error('permission-denied'));
  await ReactTestRenderer.act(async () => {
    await expect(
      dashboard().onExpenseSave('one', {
        amount: 18000,
        category: 'Dating',
        date: new Date(2026, 8, 8, 12).toISOString(),
      }),
    ).rejects.toThrow();
  });
  expect(dashboard().saveFailed).toBe(true);
  await ReactTestRenderer.act(async () => dashboard().onRetrySave());
  expect(updateDoc).toHaveBeenCalledTimes(2);
  await ReactTestRenderer.act(async () => renderer!.unmount());
});

test('updates system instruction with dynamic daily spending context', async () => {
  mockExpenseDocs = [
    {
      id: 'today-expense',
      data: () => ({
        amount: 45000,
        category: 'Food',
        date: new Date().toISOString(),
      }),
    },
  ];
  let renderer: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });

  expect(mockSetSystemInstruction).toHaveBeenCalled();
  const latestInstructionCall =
    mockSetSystemInstruction.mock.calls[
      mockSetSystemInstruction.mock.calls.length - 1
    ][0];
  expect(latestInstructionCall).toContain('45.000');
  await ReactTestRenderer.act(async () => renderer!.unmount());
});

test('launches Spotify intent when onPlayMusic tool handler executes', async () => {
  let renderer: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });

  const handlers: ToolExecutionHandlers =
    mockSetToolHandlers.mock.calls[
      mockSetToolHandlers.mock.calls.length - 1
    ][0];

  const canOpenSpy = jest
    .spyOn(Linking, 'canOpenURL')
    .mockResolvedValue(true as never);
  const openSpy = jest
    .spyOn(Linking, 'openURL')
    .mockResolvedValue(true as never);

  const result = await handlers.onPlayMusic?.({ app: 'spotify' });

  expect(canOpenSpy).toHaveBeenCalledWith('spotify:play');
  expect(openSpy).toHaveBeenCalledWith('spotify:play');
  expect(result?.success).toBe(true);
  expect(result?.message).toContain('Spotify');

  canOpenSpy.mockRestore();
  openSpy.mockRestore();
  await ReactTestRenderer.act(async () => renderer!.unmount());
});

test('deletes expense when onExpenseDelete is called', async () => {
  let renderer: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });
  const lastCallProps =
    mockDashboardScreen.mock.calls[mockDashboardScreen.mock.calls.length - 1][0];
  await ReactTestRenderer.act(async () => {
    await lastCallProps.onExpenseDelete?.('expense-to-delete');
  });
  expect(deleteDoc).toHaveBeenCalledTimes(1);
  await ReactTestRenderer.act(async () => renderer!.unmount());
});

test('executes onUpdateExpense, onDeleteExpense, and onGetDailyExpenses tool handlers', async () => {
  mockExpenseDocs = [
    {
      id: 'exp-1',
      data: () => ({
        amount: 25000,
        category: 'Food',
        merchant: 'Cafe',
        bank: 'BCA',
        date: new Date().toISOString(),
        note: 'lunch',
      }),
    },
  ];
  let renderer: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });

  const handlers: ToolExecutionHandlers =
    mockSetToolHandlers.mock.calls[
      mockSetToolHandlers.mock.calls.length - 1
    ][0];

  const updateResult = await handlers.onUpdateExpense?.({
    expense_id: 'exp-1',
    category: 'Coffee',
    note: 'latte',
  });
  expect(updateResult?.success).toBe(true);
  expect(updateDoc).toHaveBeenCalled();

  const deleteResult = await handlers.onDeleteExpense?.({
    expense_id: 'exp-1',
  });
  expect(deleteResult?.success).toBe(true);
  expect(deleteDoc).toHaveBeenCalled();

  const getResult = await handlers.onGetDailyExpenses?.();
  expect(
    getResult &&
      'expenses' in getResult &&
      Array.isArray(getResult.expenses) &&
      getResult.expenses.length,
  ).toBe(1);

  await ReactTestRenderer.act(async () => renderer!.unmount());
});

test('starts daily review when onStartDailyReview is called', async () => {
  jest.useFakeTimers();
  let renderer: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });
  const lastCallProps =
    mockDashboardScreen.mock.calls[mockDashboardScreen.mock.calls.length - 1][0];
  await ReactTestRenderer.act(async () => {
    lastCallProps.onStartDailyReview?.();
  });
  expect(mockStartSession).toHaveBeenCalled();
  await ReactTestRenderer.act(async () => {
    jest.advanceTimersByTime(1100);
  });
  expect(mockSendTextMessage).toHaveBeenCalledWith(
    expect.stringContaining('daily spending review'),
  );
  jest.useRealTimers();
  await ReactTestRenderer.act(async () => renderer!.unmount());
});


test('investments and credit card repayments reach the dashboard and Jarvis separately from spending', async () => {
  const today = new Date();
  mockExpenseDocs = [
    {
      id: 'lunch',
      data: () => ({
        amount: 25000,
        category: 'Food',
        date: new Date(today.setHours(12, 0, 0, 0)).toISOString(),
      }),
    },
    {
      id: 'stocks',
      data: () => ({
        amount: 1500000,
        category: 'Investment',
        merchant: 'Bibit',
        type: 'investment',
        date: new Date(today.setHours(13, 0, 0, 0)).toISOString(),
      }),
    },
    {
      id: 'card-payment',
      data: () => ({
        amount: 25000,
        category: 'Credit Card & Paylater',
        bank: 'BCA',
        date: new Date(today.setHours(15, 0, 0, 0)).toISOString(),
        type: 'expense',
      }),
    },
    {
      id: 'unsorted',
      data: () => ({
        amount: 80000,
        category: 'Uncategorized',
        date: new Date(today.setHours(14, 0, 0, 0)).toISOString(),
      }),
    },
  ];
  let renderer: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });

  const latestProps =
    mockDashboardScreen.mock.calls[mockDashboardScreen.mock.calls.length - 1][0];
  expect(
    latestProps.expenses.find(expense => expense.id === 'stocks'),
  ).toMatchObject({ type: 'investment', category: 'Investment' });
  expect(latestProps.categoryOptions).toContain('Investment');
  expect(
    latestProps.expenses.find(expense => expense.id === 'card-payment'),
  ).toMatchObject({ category: 'Credit Card Payment', amount: 25000 });

  const handlers: ToolExecutionHandlers =
    mockSetToolHandlers.mock.calls[
      mockSetToolHandlers.mock.calls.length - 1
    ][0];
  const recap = await handlers.onGetDailyRecap?.();
  expect(recap).toContain('IDR 105.000 across 2 expenses');
  expect(recap).toContain('invested IDR 1.500.000');
  expect((await handlers.onGetDailyExpenses?.())?.expenses).toContainEqual(
    expect.objectContaining({ id: 'card-payment', type: 'credit_repayment' }),
  );

  const context = mockSetSystemInstruction.mock.calls
    .map(call => String(call[0]))
    .pop();
  expect(context).toContain('invested IDR 1.500.000');
  expect(context).toContain('[ID: stocks] Investment IDR 1.500.000');
  expect(context).not.toContain('[ID: card-payment]');

  const result = await handlers.onUpdateExpense?.({
    expense_id: 'unsorted',
    type: 'investment',
  });
  expect(result?.success).toBe(true);
  expect(updateDoc).toHaveBeenLastCalledWith(mockExpenseDocRef, {
    updatedAt: 'SERVER_TIMESTAMP',
    category: 'Investment',
    type: 'investment',
  });

  (updateDoc as jest.Mock).mockClear();
  const rejected = await handlers.onUpdateExpense?.({
    expense_id: 'unsorted',
    type: 'savings',
  });
  expect(rejected).toMatchObject({ success: false });
  expect(rejected?.message).toContain('investment');
  expect(updateDoc).not.toHaveBeenCalled();

  await ReactTestRenderer.act(async () => renderer!.unmount());
});
