import React, {
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
  Component,
  ErrorInfo,
} from 'react';
import {
  AppState,
  PermissionsAndroid,
  Platform,
  Linking,
  Text,
  View,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import RNAndroidNotificationListener from 'react-native-android-notification-listener';
import {
  getFirestore,
  collection,
  doc,
  onSnapshot,
  updateDoc,
  deleteDoc,
  serverTimestamp,
} from '@react-native-firebase/firestore';
import { DashboardScreen } from './src/screens/DashboardScreen';
import { OrbState } from './src/components/JarvisOrb';
import { buildDayReport } from './src/expenses/expenseSummary';
import {
  normalizeDate,
  parseDay,
  parseMonth,
  dayKey,
} from './src/expenses/dates';
import {
  buildMonthRecap,
  summarizeMonthRecap,
} from './src/expenses/monthRecap';
import { buildExpenseUpdate } from './src/expenses/expenseEditing';
import {
  pairedType,
  parseTransactionType,
  reclassify,
  transactionTypeOf,
} from './src/expenses/transactionTypes';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Colors } from './src/theme/colors';
import { AuthProvider, useAuth } from './src/auth/AuthContext';
import { LoginScreen } from './src/auth/LoginScreen';
import { UserProfile } from './src/auth/types';
import {
  buildExpenseCategoryOptions,
  CREDIT_CARD_PAYMENT_CATEGORY,
  normalizeExpenseCategory,
} from './src/expenses/categories';
import {
  EditableExpense,
  ExpenseEdit,
  TransactionType,
} from './src/expenses/types';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import {
  GeminiLiveService,
  LiveSessionStatus,
  TranscriptEvent,
  buildJarvisSystemInstruction,
} from './src/services/GeminiLiveService';
import { ToolExecutionHandlers } from './src/services/JarvisToolExecutor';
import { flushPendingNotificationExpenses } from './src/notifications/notificationExpenseStore';


interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundary extends Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[Jarvis ErrorBoundary caught]', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <View style={errorStyles.container}>
          <Text style={errorStyles.title}>Let’s try that again.</Text>
          <Text style={errorStyles.message}>
            Jarvis couldn’t display this screen. Close and reopen the app to
            continue.
          </Text>
        </View>
      );
    }
    return this.props.children;
  }
}

function JarvisMainContent() {
  const {
    user,
    isLoading: isAuthLoading,
    error: authError,
    signInWithGoogle,
    signOut,
  } = useAuth();

  if (isAuthLoading) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: Colors.background,
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        <ActivityIndicator size="large" color={Colors.accent} />
      </View>
    );
  }

  // Every Firestore path is scoped to a Firebase user (Google or anonymous
  // guest); the rules refuse any request made without one.
  if (!user) {
    return <LoginScreen />;
  }

  return (
    <SignedInContent
      user={user}
      signOut={signOut}
      // A guest upgrades in place: Google is linked to the same account.
      upgradeGuest={user.isAnonymous ? signInWithGoogle : undefined}
      upgradeError={authError}
    />
  );
}

function SignedInContent({
  user,
  signOut,
  upgradeGuest,
  upgradeError,
}: {
  user: UserProfile;
  signOut: () => Promise<void>;
  upgradeGuest?: () => Promise<void>;
  upgradeError: string | null;
}) {
  const activeUserId = user.uid;

  const [isRecordingCommand, setIsRecordingCommand] = useState(false);
  const [commandText, setCommandText] = useState('');
  const [orbState, setOrbState] = useState<OrbState>('idle');
  const [notifPermission, setNotifPermission] = useState<string>('unknown');
  const [showNotifModal, setShowNotifModal] = useState(false);
  const [dailyNotes, setDailyNotes] = useState('');
  const [expenses, setExpenses] = useState<EditableExpense[]>([]);

  const [dataStatus, setDataStatus] = useState<
    'loading' | 'synced' | 'cached' | 'pending' | 'error'
  >('loading');
  const [subscriptionVersion, setSubscriptionVersion] = useState(0);
  const [failedSave, setFailedSave] = useState<{
    id: string;
    edit: ExpenseEdit;
  } | null>(null);
  const liveServiceRef = useRef<GeminiLiveService | null>(null);

  const toolHandlers: ToolExecutionHandlers = useMemo(
    () => ({
      onGetDailyRecap: args => {
        if (dataStatus === 'loading' || dataStatus === 'error')
          return 'Spending data is unavailable right now. Please try again.';
        const date = args?.date ? parseDay(args.date) : new Date();
        if (!date) return 'Please use a valid date in YYYY-MM-DD format.';
        const report = buildDayReport(expenses, date);
        const prefix =
          dataStatus === 'cached' || dataStatus === 'pending'
            ? 'From the records currently on this phone: '
            : '';
        const incomePart =
          report.incomeTotal > 0
            ? `, and received IDR ${report.incomeTotal.toLocaleString(
                'id-ID',
              )} in income`
            : '';
        const actualPart =
          report.incomeTotal > 0
            ? ` (actual spend: IDR ${report.netSpend.toLocaleString('id-ID')})`
            : '';
        const investedPart =
          report.investedTotal > 0
            ? `; you also invested IDR ${report.investedTotal.toLocaleString(
                'id-ID',
              )}, which is not counted as spending`
            : '';
        return `${prefix}For ${dayKey(
          date,
        )}, you have recorded IDR ${report.total.toLocaleString(
          'id-ID',
        )} across ${
          report.expenseCount
        } expenses${incomePart}${actualPart}${investedPart}.`;

      },
      onPlayMusic: async () => {
        try {
          const spotifyPlayUrl = 'spotify:play';
          const canPlay = await Linking.canOpenURL(spotifyPlayUrl);
          if (canPlay) {
            await Linking.openURL(spotifyPlayUrl);
            return {
              success: true,
              message: 'Connecting to your speaker and playing music on Spotify.',
            };
          }
          const spotifyUrl = 'spotify:';
          if (await Linking.canOpenURL(spotifyUrl)) {
            await Linking.openURL(spotifyUrl);
            return {
              success: true,
              message: 'Opening Spotify to play your music.',
            };
          }
          return {
            success: false,
            message: 'Spotify is not installed on this device.',
          };
        } catch {
          return {
            success: false,
            message: 'Failed to launch Spotify.',
          };
        }
      },
      onControlLight: async () => ({
        success: false,
        message:
          'Your Prolink DS-3601 lamp still needs to be connected to Jarvis. Use mEzee for now.',
      }),
      onUpdateExpense: async ({ expense_id, category, note, type }) => {
        const expense = expenses.find(item => item.id === expense_id);
        if (!expense) {
          return {
            success: false,
            message: `Expense with ID ${expense_id} not found.`,
          };
        }
        const requestedType = type ? parseTransactionType(type) : undefined;
        if (requestedType === null) {
          return {
            success: false,
            message: 'Type must be "expense", "income", or "investment".',
          };
        }
        const updateData: Record<string, unknown> = {
          updatedAt: serverTimestamp(),
        };
        if (category?.trim() || requestedType) {
          const next = reclassify(
            { category: expense.category, type: expense.type ?? 'expense' },
            { category: category?.trim() || undefined, type: requestedType },
          );
          if (next.category !== expense.category) {
            updateData.category = next.category;
          }
          updateData.type = next.type;
        }
        if (note !== undefined) {
          updateData.note = note.trim();
        }
        try {
          const expenseRef = doc(
            collection(getFirestore(), 'users', activeUserId, 'expenses'),
            expense_id,
          );
          await updateDoc(expenseRef, updateData);
          triggerHaptic('impactLight');
          return {
            success: true,
            message: `Successfully updated expense ${expense_id}${
              updateData.category ? ` to category ${updateData.category}` : ''
            }${requestedType ? ` as ${requestedType}` : ''}${
              note ? ` with note "${note}"` : ''
            }.`,
          };
        } catch (error) {
          return {
            success: false,
            message: `Failed to update expense: ${
              error instanceof Error ? error.message : String(error)
            }`,
          };
        }
      },
      onDeleteExpense: async ({ expense_id }) => {
        try {
          const expenseRef = doc(
            collection(getFirestore(), 'users', activeUserId, 'expenses'),
            expense_id,
          );
          await deleteDoc(expenseRef);
          triggerHaptic('impactLight');
          return {
            success: true,
            message: `Successfully deleted expense ${expense_id}.`,
          };
        } catch (error) {
          return {
            success: false,
            message: `Failed to delete expense: ${
              error instanceof Error ? error.message : String(error)
            }`,
          };
        }
      },
      onGetDailyExpenses: ({ date } = {}) => {
        const targetDate = date ? parseDay(date) : new Date();
        if (!targetDate) return { expenses: [] };
        const report = buildDayReport(expenses, targetDate);
        return {
          expenses: report.expenses.map(item => ({
            id: item.id,
            amount: item.amount,
            merchant: item.merchant,
            bank: item.bank,
            category: item.category,
            type: transactionTypeOf(item),
            date: item.date,
            note: item.note || '',
          })),
        };
      },
      onGetMonthlyRecap: ({ month } = {}) => {
        if (dataStatus === 'loading' || dataStatus === 'error')
          return {
            error: 'Spending data is unavailable right now. Please try again.',
          };
        const target = month ? parseMonth(month) : new Date();
        if (!target)
          return { error: 'Please use a valid month in YYYY-MM format.' };
        const summary = summarizeMonthRecap(
          buildMonthRecap(expenses, target),
        );
        return dataStatus === 'cached' || dataStatus === 'pending'
          ? { ...summary, note: 'From the records currently on this phone.' }
          : summary;
      },
    }),
    [expenses, dataStatus, activeUserId],
  );

  const spendingContext = useMemo(() => {
    const today = new Date();
    const todayReport = buildDayReport(expenses, today);
    const summaryLine = `Today (${dayKey(today)}): IDR ${todayReport.total.toLocaleString(
      'id-ID',
    )} spent across ${todayReport.expenseCount} expenses${
      todayReport.incomeTotal > 0
        ? `, IDR ${todayReport.incomeTotal.toLocaleString(
            'id-ID',
          )} received in income (actual spend: IDR ${todayReport.netSpend.toLocaleString(
            'id-ID',
          )})`
        : ''
    }${
      todayReport.investedTotal > 0
        ? `; invested IDR ${todayReport.investedTotal.toLocaleString(
            'id-ID',
          )} (investments are not spending)`
        : ''
    }.`;

    const reviewItems = todayReport.expenses.filter(
      item => transactionTypeOf(item) !== 'credit_repayment',
    );
    if (reviewItems.length === 0) {
      return `${summaryLine}\nNo transactions to review today.`;
    }

    const items = reviewItems.map((item, index) => {
      const timeStr = new Date(item.date).toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
      });
      const typeStr = TYPE_LABELS[item.type ?? 'expense'];
      const noteStr = item.note ? `, note: "${item.note}"` : ', no note';
      return `${index + 1}. [ID: ${item.id}] ${typeStr} IDR ${item.amount.toLocaleString(
        'id-ID',
      )} at ${timeStr} from ${item.merchant} (${item.bank}), category: ${item.category}${noteStr}`;
    });

    return `${summaryLine}\nTODAY'S TRANSACTIONS (FOR 1-BY-1 REVIEW):\n${items.join('\n')}`;
  }, [expenses]);

  const triggerHaptic = (
    style: 'impactLight' | 'selection' = 'impactLight',
  ) => {
    try {
      ReactNativeHapticFeedback?.trigger?.(style, {
        enableVibrateFallback: true,
        ignoreAndroidSystemSettings: false,
      });
    } catch {
      // Haptics optional fallback
    }
  };

  useEffect(() => {
    const liveService = new GeminiLiveService({});
    liveServiceRef.current = liveService;

    const unsubStatus = liveService.on(
      'status',
      (status: LiveSessionStatus) => {
        console.log('[Jarvis App] Live status changed to:', status);
        if (status === 'listening') {
          triggerHaptic('selection');
          setOrbState('listening');
          setIsRecordingCommand(true);
          setCommandText(prev =>
            prev.startsWith('"') || prev.startsWith('Jarvis:')
              ? prev
              : 'Listening...',
          );
        } else if (status === 'speaking') {
          triggerHaptic('impactLight');
          setOrbState('speaking');
          setIsRecordingCommand(true);
        } else if (status === 'idle' || status === 'disconnected') {
          setOrbState('idle');
          setIsRecordingCommand(false);
          setCommandText(prev =>
            prev === 'Connecting to Jarvis...' ? '' : prev,
          );
        } else if (status === 'connecting') {
          setOrbState('listening');
          setIsRecordingCommand(true);
          setCommandText('Connecting to Jarvis...');
        } else if (status === 'error') {
          setOrbState('idle');
          setIsRecordingCommand(false);
          setCommandText('Connection error. Please try again.');
        }
      },
    );

    const unsubTranscript = liveService.on(
      'transcript',
      (evt: TranscriptEvent) => {
        if (evt.role === 'user') {
          setCommandText(`"${evt.text}"`);
        } else {
          setCommandText(`Jarvis: "${evt.text}"`);
        }
      },
    );

    return () => {
      unsubStatus();
      unsubTranscript();
      liveService.stopSession();
    };
  }, []);

  useEffect(() => {
    liveServiceRef.current?.setSystemInstruction(
      buildJarvisSystemInstruction(spendingContext),
    );
  }, [spendingContext]);

  useEffect(() => {
    liveServiceRef.current?.setToolHandlers(toolHandlers);
  }, [toolHandlers]);


  // Request Android audio recording permission
  const requestAudioPermission = useCallback(async () => {
    if (Platform.OS === 'android') {
      try {
        const granted = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
          {
            title: 'Jarvis Microphone Permission',
            message:
              'Jarvis requires microphone access for real-time conversational voice interaction.',
            buttonPositive: 'Grant Permission',
          },
        );
        return granted === PermissionsAndroid.RESULTS.GRANTED;
      } catch (err) {
        console.warn('[Jarvis] Error requesting RECORD_AUDIO permission:', err);
        return false;
      }
    }
    return true;
  }, []);

  const startListening = useCallback(async () => {
    const granted = await requestAudioPermission();
    if (!granted) {
      console.warn('[Jarvis] Microphone permission denied');
      return;
    }
    await liveServiceRef.current?.startSession();
  }, [requestAudioPermission]);

  const stopListening = useCallback(() => {
    liveServiceRef.current?.stopSession();
  }, []);

  const startDailyReview = useCallback(async () => {
    await startListening();
    setTimeout(() => {
      liveServiceRef.current?.sendTextMessage(
        'Jarvis, let’s do my daily spending review 1 by 1.',
      );
    }, 1000);
  }, [startListening]);

  // Deep Link (e.g. from homescreen shortcut or widget: jarvis://listen)
  useEffect(() => {
    const handleDeepLink = (url: string | null) => {
      if (url === 'jarvis://listen') {
        setTimeout(() => startListening(), 500);
      }
    };

    Linking.getInitialURL().then(handleDeepLink);
    const subscription = Linking.addEventListener('url', ({ url }) => {
      handleDeepLink(url);
    });

    return () => {
      subscription.remove();
    };
  }, [startListening]);

  // Check notification listener permission
  const checkNotificationPermission = useCallback(async () => {
    try {
      const status = await RNAndroidNotificationListener.getPermissionStatus();
      console.log('[Jarvis] Notification listener permission status:', status);
      setNotifPermission(status);
      if (status !== 'authorized') {
        setShowNotifModal(true);
      } else {
        setShowNotifModal(false);
      }
    } catch (err) {
      console.warn('[Jarvis] Failed to check notification permission:', err);
    }
  }, []);

  // Check notification permission on mount and when app returns to foreground
  useEffect(() => {
    checkNotificationPermission();

    const subscription = AppState.addEventListener('change', nextAppState => {
      if (nextAppState === 'active') {
        // Re-check when user comes back from Settings
        checkNotificationPermission();
      }
    });

    return () => {
      subscription.remove();
    };
  }, [checkNotificationPermission]);

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;

    try {
      setDataStatus('loading');
      const db = getFirestore();
      const expensesRef = collection(db, 'users', activeUserId, 'expenses');

      unsubscribe = onSnapshot(
        expensesRef,
        { includeMetadataChanges: true },
        snapshot => {
          if (!snapshot.metadata?.fromCache) {
            flushPendingNotificationExpenses(activeUserId);
          }
          const savedExpenses = snapshot.docs
            .map(expenseDoc =>
              toEditableExpense(expenseDoc.id, expenseDoc.data()),
            )
            .filter((expense): expense is EditableExpense => expense !== null)
            .sort(
              (first, second) =>
                Date.parse(second.date) - Date.parse(first.date),
            );

          setExpenses(savedExpenses);
          setDataStatus(
            snapshot.metadata?.hasPendingWrites
              ? 'pending'
              : snapshot.metadata?.fromCache
              ? 'cached'
              : 'synced',
          );
        },
        err => {
          setDataStatus('error');
          console.warn('[Jarvis] Failed to subscribe to expense updates:', err);
        },
      );
    } catch (err) {
      setDataStatus('error');
      console.warn('[Jarvis] Failed to start expense subscription:', err);
    }

    return () => {
      unsubscribe?.();
    };
  }, [subscriptionVersion, activeUserId]);

  const categoryOptions = useMemo(
    () =>
      buildExpenseCategoryOptions(expenses.map(expense => expense.category)),
    [expenses],
  );

  const handleExpenseSave = useCallback(
    async (expenseId: string, edit: ExpenseEdit) => {
      const expense = expenses.find(item => item.id === expenseId);
      if (!expense)
        throw new Error(
          'This expense is no longer available. Please reopen it.',
        );
      const update = buildExpenseUpdate(expense, edit);
      const expenseRef = doc(
        collection(getFirestore(), 'users', activeUserId, 'expenses'),
        expenseId,
      );
      try {
        await updateDoc(expenseRef, {
          ...update,
          userId: activeUserId,
          ledgerId: activeUserId,
          updatedAt: serverTimestamp(),
        });
        setFailedSave(previous =>
          previous?.id === expenseId ? null : previous,
        );
      } catch (error) {
        setFailedSave({ id: expenseId, edit });
        throw error;
      }
    },
    [expenses, activeUserId],
  );

  const handleExpenseDelete = useCallback(
    async (expenseId: string) => {
      const expenseRef = doc(
        collection(getFirestore(), 'users', activeUserId, 'expenses'),
        expenseId,
      );
      try {
        await deleteDoc(expenseRef);
        triggerHaptic('impactLight');
      } catch (error) {
        console.error('[Jarvis] Failed to delete expense:', error);
        throw error;
      }
    },
    [activeUserId],
  );

  return (
    <DashboardScreen
      isRecordingCommand={isRecordingCommand}
      commandText={commandText}
      orbState={orbState}
      startListening={startListening}
      stopListening={stopListening}
      dataStatus={dataStatus}
      onRetry={() => setSubscriptionVersion(value => value + 1)}
      notifPermission={notifPermission}
      showNotifModal={showNotifModal}
      setShowNotifModal={setShowNotifModal}
      onRequestNotifPermission={() => {
        RNAndroidNotificationListener.requestPermission();
      }}
      dailyNotes={dailyNotes}
      setDailyNotes={setDailyNotes}
      expenses={expenses}
      categoryOptions={categoryOptions}
      onExpenseSave={handleExpenseSave}
      onExpenseDelete={handleExpenseDelete}
      onStartDailyReview={startDailyReview}
      saveFailed={failedSave !== null}
      onRetrySave={() => {
        if (failedSave)
          handleExpenseSave(failedSave.id, failedSave.edit).catch(() => {});
      }}
      onDismissSaveError={() => setFailedSave(null)}
      user={user}
      onSignOut={signOut}
      onSignInRequest={upgradeGuest}
      signInError={upgradeError}
    />
  );
}

export default function App(): React.JSX.Element {
  return (
    <ErrorBoundary>
      <SafeAreaProvider>
        <AuthProvider>
          <JarvisMainContent />
        </AuthProvider>
      </SafeAreaProvider>
    </ErrorBoundary>
  );
}

const TYPE_LABELS: Record<TransactionType, string> = {
  expense: 'Expense',
  income: 'Income (+)',
  investment: 'Investment',
};

function toEditableExpense(
  expenseId: string,
  data: Record<string, unknown>,
): EditableExpense | null {
  const amount = normalizeAmount(data.amount);
  const date = normalizeDate(data.date) ?? normalizeDate(data.createdAt);

  if (amount <= 0 || !date) {
    return null;
  }

  const savedCategory = normalizeExpenseCategory(data.category);
  const bank = normalizeString(data.bank) || 'Unknown';
  const type: TransactionType =
    pairedType(savedCategory) ?? parseTransactionType(data.type) ?? 'expense';
  const category =
    transactionTypeOf({ category: savedCategory, bank, type }) ===
    'credit_repayment'
      ? CREDIT_CARD_PAYMENT_CATEGORY
      : savedCategory;
  const note = normalizeString(data.note);

  return {
    id: expenseId,
    amount,
    merchant: normalizeString(data.merchant) || 'Unknown',
    category,
    bank,
    date: date.toISOString(),
    type,
    ...(note ? { note } : {}),
    ...(typeof data.originalAmount === 'number'
      ? { originalAmount: data.originalAmount }
      : {}),
    ...(typeof data.originalCategory === 'string'
      ? { originalCategory: data.originalCategory }
      : category !== savedCategory
      ? { originalCategory: savedCategory }
      : {}),
  };
}

function normalizeAmount(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.round(value);
  }

  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.round(parsed) : 0;
  }

  return 0;
}

function normalizeString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

const errorStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F5F4F0',
    padding: 32,
    justifyContent: 'center',
    gap: 16,
  },
  title: { color: '#222824', fontFamily: 'serif', fontSize: 28 },
  message: { color: '#636B65', fontSize: 16, lineHeight: 24 },
});
