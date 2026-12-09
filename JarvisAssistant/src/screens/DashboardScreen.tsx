import React, { useEffect, useMemo, useState } from 'react';
import {
  AppState,
  FlatList,
  Linking,
  NativeModules,
  ScrollView,
  StatusBar,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AnimatedPressable } from '../components/AnimatedPressable';
import { Calendar } from '../components/Calendar';
import { ExpenseEditor } from '../components/ExpenseEditor';
import { Icon, categoryAppearance } from '../components/Icon';
import { MonthRecapCard, MonthRecapDetails } from '../components/MonthRecap';
import { Sheet } from '../components/Sheet';
import { OrbState } from '../components/JarvisOrb';
import { PrivacyTransparencyModal } from '../components/PrivacyTransparencyModal';
import {
  addDays,
  addMonths,
  dayKey,
  monthKey,
  parseDay,
  parseMonth,
} from '../expenses/dates';
import { buildDayReport } from '../expenses/expenseSummary';
import { compactMoney, money } from '../expenses/money';
import { buildMonthRecap } from '../expenses/monthRecap';
import { isBcaRepaymentCategory } from '../expenses/categories';
import { EditableExpense, ExpenseEdit } from '../expenses/types';
import { transactionTypeOf } from '../expenses/transactionTypes';
import { UserProfile } from '../auth/types';
import { Colors } from '../theme/colors';
import { dashboardStyles as s } from './DashboardScreen.styles';

export interface DashboardScreenProps {
  isRecordingCommand: boolean;
  commandText: string;
  orbState: OrbState;
  notifPermission: string;
  showNotifModal: boolean;
  expenses: EditableExpense[];
  categoryOptions: string[];
  dataStatus: 'loading' | 'synced' | 'cached' | 'pending' | 'error';
  setShowNotifModal: (show: boolean) => void;
  startListening: () => void;
  stopListening: () => void;
  onExpenseSave: (id: string, edit: ExpenseEdit) => Promise<void>;
  onExpenseDelete?: (id: string) => Promise<void>;
  onRequestNotifPermission: () => void;
  onRetry: () => void;
  saveFailed?: boolean;
  onRetrySave?: () => void;
  onDismissSaveError?: () => void;
  dailyNotes: string;
  setDailyNotes: (notes: string) => void;
  onStartDailyReview?: () => void;
  user?: UserProfile | null;
  onSignOut?: () => void;
  onSignInRequest?: () => void;
  signInError?: string | null;
}
export const DashboardScreen: React.FC<DashboardScreenProps> = props => {
  const [tab, setTab] = useState<'today' | 'home'>('today');
  const [now, setNow] = useState(new Date());
  const [chosenDay, setChosenDay] = useState<string | null>(null);
  const [panel, setPanel] = useState<
    'calendar' | 'voice' | 'settings' | 'month' | null
  >(null);
  const [recapMonthKey, setRecapMonthKey] = useState(() => monthKey(now));
  const [editing, setEditing] = useState<EditableExpense | null>(null);
  const [rebindStatus, setRebindStatus] = useState<string | null>(null);
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);

  const handleRebindListener = async () => {
    try {
      if (NativeModules.NotificationManagerModule?.rebindListener) {
        await NativeModules.NotificationManagerModule.rebindListener();
        setRebindStatus('Reconnected successfully');
      } else {
        setRebindStatus('Reconnected');
      }
    } catch {
      setRebindStatus('Failed to reconnect');
    }
    setTimeout(() => setRebindStatus(null), 3000);
  };

  const handleOpenBatterySettings = () => {
    Linking.openSettings();
  };
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = setInterval(tick, 30000);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') tick();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
  const selected = chosenDay ? parseDay(chosenDay)! : now;
  const selectedKey = dayKey(selected);
  const isToday = selectedKey === dayKey(now);
  const report = useMemo(
    () => buildDayReport(props.expenses, selected),
    [props.expenses, selected],
  );
  const selectDay = (date: Date) =>
    setChosenDay(dayKey(date) === dayKey(new Date()) ? null : dayKey(date));
  const selectedMonthKey = monthKey(selected);
  const currentMonthKey = monthKey(now);
  const selectedMonthRecap = useMemo(
    () => buildMonthRecap(props.expenses, parseMonth(selectedMonthKey)!, now),
    [props.expenses, selectedMonthKey, now],
  );
  const sheetMonthRecap = useMemo(
    () =>
      panel === 'month'
        ? buildMonthRecap(props.expenses, parseMonth(recapMonthKey)!, now)
        : null,
    [panel, props.expenses, recapMonthKey, now],
  );
  const earliestMonthKey = useMemo(
    () =>
      props.expenses.reduce((earliest, expense) => {
        const date = new Date(expense.date);
        if (!Number.isFinite(date.getTime())) return earliest;
        const key = monthKey(date);
        return key < earliest ? key : earliest;
      }, currentMonthKey),
    [props.expenses, currentMonthKey],
  );
  const shiftRecapMonth = (months: number) =>
    setRecapMonthKey(key => monthKey(addMonths(parseMonth(key)!, months)));
  const maxBar = Math.max(...report.week.map(day => day.total), 1);
  const ready = props.dataStatus !== 'loading' && props.dataStatus !== 'error';
  const statusText = {
    loading: 'Loading your expenses…',
    synced: 'Up to date',
    cached: 'Offline · showing saved records',
    pending: 'Changes waiting to sync',
    error: 'Couldn’t load expenses',
  }[props.dataStatus];
  const activeTitle = props.isRecordingCommand
    ? props.orbState === 'speaking'
      ? 'Jarvis is speaking'
      : 'Jarvis is listening'
    : 'Ask Jarvis';
  const openVoice = () => setPanel('voice');

  const header = (
    <>
      <View style={s.top}>
        <View style={s.brand}>
          <View style={s.brandMark}>
            <Icon name="spark" color={Colors.accent} size={21} />
          </View>
          <Text style={s.brandName}>jarvis</Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <AnimatedPressable
            testID="header-profile-button"
            onPress={() => setPanel('settings')}
            accessibilityLabel={
              props.user
                ? `Signed in as ${props.user.displayName || props.user.email}`
                : 'Guest mode'
            }
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              backgroundColor: Colors.mint,
              borderWidth: 1,
              borderColor: '#D2DCD0',
              paddingHorizontal: 12,
              paddingVertical: 5,
              borderRadius: 16,
              gap: 6,
            }}
          >
            <Text
              style={{
                fontSize: 12,
                fontWeight: '600',
                color: Colors.accent,
              }}
            >
              {props.user ? props.user.displayName || 'Account' : 'Guest'}
            </Text>
          </AnimatedPressable>
          <AnimatedPressable
            onPress={() => setPanel('settings')}
            accessibilityLabel="Open settings"
            style={s.iconButton}
          >
            <Icon name="settings" />
          </AnimatedPressable>
        </View>
      </View>
      <View style={s.intro}>
        <Text style={s.eyebrow}>YOUR EVERYDAY COMPANION</Text>
        <Text accessibilityRole="header" style={s.title}>
          {tab === 'today'
            ? 'A little more clarity.'
            : 'Make yourself at home.'}
        </Text>
      </View>
    </>
  );
  const spendingHeader = (
    <>
      {header}
      <View style={s.dateHeader}>
        <AnimatedPressable
          onPress={() => setPanel('calendar')}
          accessibilityLabel="Choose a date"
          style={s.dateLabel}
        >
          <Text style={s.month}>
            {selected.toLocaleDateString('en-GB', {
              month: 'long',
              year: 'numeric',
            })}
          </Text>
          <Icon name="calendar" size={18} />
        </AnimatedPressable>
        {!isToday && (
          <AnimatedPressable
            onPress={() => setChosenDay(null)}
            accessibilityLabel="Return to today"
            style={s.todayButton}
          >
            <Text style={s.link}>Today</Text>
          </AnimatedPressable>
        )}
        <AnimatedPressable
          onPress={() => selectDay(addDays(selected, -7))}
          style={s.iconButton}
          accessibilityLabel="Previous week"
        >
          <Icon name="chevronLeft" size={18} />
        </AnimatedPressable>
        <AnimatedPressable
          disabled={addDays(report.week[0].date, 7) > now}
          onPress={() =>
            selectDay(addDays(selected, 7) > now ? now : addDays(selected, 7))
          }
          style={s.iconButton}
          accessibilityLabel="Next week"
        >
          <Icon
            name="chevronRight"
            size={18}
            color={
              addDays(report.week[0].date, 7) > now
                ? '#AFB4AD'
                : Colors.textPrimary
            }
          />
        </AnimatedPressable>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={s.days}
      >
        {report.week.map(day => {
          const active = dayKey(day.date) === selectedKey;
          return (
            <AnimatedPressable
              key={day.label}
              onPress={() => selectDay(day.date)}
              disabled={day.date > now}
              accessibilityLabel={`${day.date.toDateString()}, ${
                ready ? money(day.total) : 'spending unavailable'
              }`}
              accessibilityState={{
                selected: active,
                disabled: day.date > now,
              }}
              style={s.dayCell}
            >
              <Text style={[s.weekday, active && s.activeLabel]}>
                {day.label.slice(0, 1)}
              </Text>
              <View style={[s.dayCircle, active && s.dayCircleActive]}>
                <Text
                  style={[
                    s.dayNumber,
                    active && s.dayNumberActive,
                    day.date > now && s.future,
                  ]}
                >
                  {day.date.getDate()}
                </Text>
              </View>
              <View
                style={[
                  s.dot,
                  ready &&
                    day.total > 0 &&
                    (active ? s.dotActive : s.dotRecorded),
                ]}
              />
            </AnimatedPressable>
          );
        })}
      </ScrollView>
      <View style={s.summary}>
        <View style={s.rowBetween}>
          <Text style={s.meta}>
            {isToday
              ? 'Today’s spending'
              : selected.toLocaleDateString('en-GB', {
                  weekday: 'long',
                  day: 'numeric',
                  month: 'short',
                })}
          </Text>
          <Text style={s.count}>
            {ready
              ? [
                  `${report.expenseCount} expenses`,
                  report.incomeCount > 0 && `${report.incomeCount} income`,
                  report.investmentCount > 0 &&
                    `${report.investmentCount} invested`,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : '—'}
          </Text>
        </View>
        <Text
          style={s.total}
          adjustsFontSizeToFit
          minimumFontScale={0.65}
          numberOfLines={1}
        >
          {ready ? money(report.total) : '—'}
        </Text>
        {ready && (report.incomeTotal > 0 || report.investedTotal > 0) && (
          <View style={s.netSummaryRow}>
            {report.incomeTotal > 0 && (
              <>
                <View style={s.incomeBadgeRow}>
                  <Text style={s.incomeBadgeText}>
                    {`Received: +${money(report.incomeTotal)}`}
                  </Text>
                </View>
                <View
                  style={[
                    s.actualSpendBadge,
                    report.netSpend < 0
                      ? s.actualSpendBadgeSurplus
                      : s.actualSpendBadgeDeficit,
                  ]}
                >
                  <Text
                    style={[
                      s.actualSpendText,
                      report.netSpend < 0
                        ? s.actualSpendTextSurplus
                        : s.actualSpendTextDeficit,
                    ]}
                  >
                    {report.netSpend < 0
                      ? `Net saved: +${money(Math.abs(report.netSpend))}`
                      : `Actual spend: ${money(report.netSpend)}`}
                  </Text>
                </View>
              </>
            )}
            {report.investedTotal > 0 && (
              <View style={s.investedBadge}>
                <Text style={s.investedBadgeText}>
                  {`Invested: ${money(report.investedTotal)}`}
                </Text>
              </View>
            )}
          </View>
        )}
        <View style={s.summaryDivider} />
        <View style={s.rowBetween}>
          <View>
            <Text style={s.smallHeading}>
              {dayKey(report.week[0].date) ===
              dayKey(addDays(now, -((now.getDay() + 6) % 7)))
                ? 'This week'
                : `Week of ${report.week[0].date.toLocaleDateString('en-GB', {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                  })}`}
            </Text>
            {ready &&
              (report.weekIncomeTotal > 0 || report.weekInvestedTotal > 0) && (
                <Text style={s.weekBreakdown}>
                  {[
                    `${money(report.weekTotal)} spent`,
                    report.weekIncomeTotal > 0 &&
                      `+${money(report.weekIncomeTotal)} earned`,
                    report.weekInvestedTotal > 0 &&
                      `${money(report.weekInvestedTotal)} invested`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              )}
          </View>
          <View
            style={
              ready && report.weekIncomeTotal > 0 ? s.weekRight : undefined
            }
          >
            {ready && report.weekIncomeTotal > 0 && (
              <Text style={s.weekActualLabel}>Actual spend</Text>
            )}
            <Text
              style={[
                s.weekTotal,
                ready &&
                  report.weekIncomeTotal > 0 &&
                  report.weekNetSpend < 0 &&
                  s.weekTotalSurplus,
              ]}
            >
              {ready
                ? report.weekIncomeTotal > 0
                  ? report.weekNetSpend < 0
                    ? `-${money(Math.abs(report.weekNetSpend))}`
                    : money(report.weekNetSpend)
                  : money(report.weekTotal)
                : '—'}
            </Text>
          </View>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.chart}
        >
          {report.week.map(day => {
            const active = dayKey(day.date) === selectedKey;
            const barHeight = ready
              ? Math.max(day.total > 0 ? 6 : 3, (day.total / maxBar) * 56)
              : 3;
            return (
              <AnimatedPressable
                key={day.label}
                onPress={() => selectDay(day.date)}
                disabled={day.date > now}
                accessibilityLabel={`${day.label}, ${
                  ready ? money(day.total) : 'spending unavailable'
                }`}
                accessibilityState={{ selected: active }}
                style={s.barColumn}
              >
                <Text numberOfLines={1} style={s.barValue}>
                  {ready && day.total > 0 ? compactMoney(day.total) : '–'}
                </Text>
                <View style={s.barTrack}>
                  <View
                    style={[
                      s.bar,
                      { height: barHeight },
                      active ? s.barActive : s.barMuted,
                    ]}
                  />
                </View>
                <Text style={[s.chartLabel, active && s.activeLabel]}>
                  {day.label}
                </Text>
              </AnimatedPressable>
            );
          })}
        </ScrollView>
      </View>
      <MonthRecapCard
        recap={selectedMonthRecap}
        ready={ready}
        onPress={() => {
          setRecapMonthKey(selectedMonthKey);
          setPanel('month');
        }}
      />
      <View style={s.listHeading}>
        <View>
          <Text accessibilityRole="header" style={s.sectionTitle}>
            {isToday ? 'Today’s expenses' : 'Your expenses'}
          </Text>
          <Text style={s.meta}>Tap to edit</Text>
        </View>
        {isToday && report.expenseCount > 0 && props.onStartDailyReview && (
          <AnimatedPressable
            onPress={props.onStartDailyReview}
            accessibilityLabel="Review with Jarvis"
            style={s.reviewChip}
          >
            <Icon name="spark" color={Colors.accent} size={14} />
            <Text style={s.reviewChipText}>Review with Jarvis</Text>
          </AnimatedPressable>
        )}
      </View>
      {props.dataStatus !== 'synced' && (
        <View style={s.notice}>
          <Text accessibilityLiveRegion="polite" style={s.noticeText}>
            {statusText}
          </Text>
          {props.dataStatus === 'error' && (
            <AnimatedPressable onPress={props.onRetry} style={s.retry}>
              <Text style={s.link}>Retry</Text>
            </AnimatedPressable>
          )}
        </View>
      )}
    </>
  );

  return (
    <SafeAreaView
      style={s.container}
      edges={['top', 'left', 'right', 'bottom']}
    >
      <StatusBar barStyle="dark-content" backgroundColor={Colors.background} />
      {tab === 'today' ? (
        <FlatList
          data={ready ? report.expenses : []}
          keyExtractor={expense => expense.id}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={s.list}
          ListHeaderComponent={spendingHeader}
          ListEmptyComponent={
            <View style={s.empty}>
              <View style={s.emptyIcon}>
                <Icon name="wallet" size={28} />
              </View>
              <Text style={s.emptyTitle}>
                {ready
                  ? 'A quiet day for your wallet.'
                  : props.dataStatus === 'error'
                  ? 'Your expenses are unavailable.'
                  : 'Gathering your day…'}
              </Text>
              <Text style={s.emptyText}>
                {ready
                  ? 'No expenses recorded for this day. New spending notifications will appear here.'
                  : 'Your totals will appear when spending data is available.'}
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const isIncome = item.type === 'income';
            const isRepayment = transactionTypeOf(item) === 'credit_repayment';
            const appearance = categoryAppearance(item.category);
            const merchant =
              !(isRepayment && isBcaRepaymentCategory(item.merchant, item.bank)) &&
              item.merchant !== item.category &&
              item.merchant !== 'Unknown'
                ? `${item.merchant} · `
                : '';
            const amountPrefix = isIncome ? '+' : '';
            return (
              <AnimatedPressable
                onPress={() => setEditing(item)}
                accessibilityLabel={`Edit ${item.category}, ${amountPrefix}${money(
                  item.amount,
                )}${item.note ? `, note: ${item.note}` : ''}`}
                style={s.expenseCard}
              >
                <View
                  style={[
                    s.categoryIcon,
                    { backgroundColor: appearance.background },
                  ]}
                >
                  <Icon name={appearance.icon} color={appearance.color} />
                </View>
                <View style={s.expenseBody}>
                  <View style={s.expenseMain}>
                    <Text style={s.expenseCategory}>{item.category}</Text>
                    <Text
                      style={[
                        s.expenseAmount,
                        isIncome && s.incomeAmount,
                        item.type === 'investment' && s.investedAmount,
                      ]}
                    >
                      {`${amountPrefix}${money(item.amount)}`}
                    </Text>
                  </View>
                  <Text style={s.expenseMeta}>
                    {merchant}
                    {item.bank} ·{' '}
                    {isRepayment && 'Excluded from spending · '}
                    {new Date(item.date).toLocaleTimeString('en-GB', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </Text>
                  {!!item.note && (
                    <Text style={s.expenseNote} numberOfLines={2}>
                      {item.note}
                    </Text>
                  )}
                </View>
                <Icon name="chevronRight" size={14} color="#8B938B" />
              </AnimatedPressable>

            );
          }}
          ListFooterComponent={
            <Text style={s.footerNote}>
              Your day, in your phone’s timezone.
            </Text>
          }
        />
      ) : (
        <ScrollView
          contentContainerStyle={s.list}
          showsVerticalScrollIndicator={false}
        >
          {header}
          <Text style={s.homeIntro}>
            A place for the things Jarvis will help you control.
          </Text>
          <View style={s.deviceCard}>
            <View style={s.deviceIcon}>
              <Icon name="lamp" size={32} />
            </View>
            <Text style={s.deviceBadge}>SETUP NEXT</Text>
            <Text style={s.deviceName}>Your Prolink lamp</Text>
            <Text style={s.deviceMeta}>DS-3601 · 9W · mEzee</Text>
            <Text style={s.deviceDescription}>
              Keep using mEzee for now. We’ll connect your lamp to Jarvis after
              the design update.
            </Text>
          </View>
          <View style={s.deviceCard}>
            <View style={s.deviceIcon}>
              <Icon name="speaker" size={32} />
            </View>
            <Text style={s.deviceBadge}>AWAITING ARRIVAL</Text>
            <Text style={s.deviceName}>Your Bluetooth speaker</Text>
            <Text style={s.deviceDescription}>
              Once it arrives, we’ll test pairing and music playback at home.
            </Text>
          </View>
          <View style={s.homeVoice}>
            <Icon name="spark" />
            <Text style={s.homeVoiceText}>
              In the meantime, ask Jarvis about your spending.
            </Text>
          </View>
        </ScrollView>
      )}
      {props.saveFailed && (
        <View style={s.notice}>
          <Text accessibilityRole="alert" style={s.noticeText}>
            An expense change could not sync. Retry to save it.
          </Text>
          <AnimatedPressable
            accessibilityLabel="Retry expense save"
            style={s.retry}
            onPress={props.onRetrySave}
          >
            <Text style={s.link}>Retry</Text>
          </AnimatedPressable>
          <AnimatedPressable
            accessibilityLabel="Dismiss save error"
            style={s.iconButton}
            onPress={props.onDismissSaveError}
          >
            <Icon name="close" size={18} />
          </AnimatedPressable>
        </View>
      )}
      <View style={s.navigation}>
        <AnimatedPressable
          onPress={() => setTab('today')}
          accessibilityRole="tab"
          accessibilityState={{ selected: tab === 'today' }}
          style={s.navItem}
        >
          <Icon
            name="calendar"
            color={tab === 'today' ? Colors.coral : Colors.textSecondary}
            size={21}
          />
          <Text style={[s.navLabel, tab === 'today' && s.navActive]}>
            Today
          </Text>
        </AnimatedPressable>
        <AnimatedPressable
          onPress={openVoice}
          style={s.voiceButton}
          accessibilityLabel={activeTitle}
        >
          <Icon name="mic" color="#FFFFFF" size={19} />
          <Text style={s.voiceButtonText}>
            {props.isRecordingCommand
              ? props.orbState === 'speaking'
                ? 'Speaking'
                : 'Listening'
              : 'Ask Jarvis'}
          </Text>
        </AnimatedPressable>
        <AnimatedPressable
          onPress={() => setTab('home')}
          accessibilityRole="tab"
          accessibilityState={{ selected: tab === 'home' }}
          style={s.navItem}
        >
          <Icon
            name="home"
            color={tab === 'home' ? Colors.coral : Colors.textSecondary}
            size={21}
          />
          <Text style={[s.navLabel, tab === 'home' && s.navActive]}>Home</Text>
        </AnimatedPressable>
      </View>
      {editing && (
        <ExpenseEditor
          expense={editing}
          categories={props.categoryOptions}
          onSave={props.onExpenseSave}
          onDelete={props.onExpenseDelete}
          onClose={() => setEditing(null)}
        />
      )}
      {panel === 'calendar' && (
        <Sheet title="Choose a day" onClose={() => setPanel(null)}>
          <Calendar
            value={selected}
            onSelect={date => {
              selectDay(date);
              setPanel(null);
            }}
          />
        </Sheet>
      )}
      {panel === 'month' && sheetMonthRecap && (
        <Sheet title="Month recap" onClose={() => setPanel(null)}>
          <MonthRecapDetails
            recap={sheetMonthRecap}
            canGoBack={recapMonthKey > earliestMonthKey}
            canGoForward={recapMonthKey < currentMonthKey}
            onPrevious={() => shiftRecapMonth(-1)}
            onNext={() => shiftRecapMonth(1)}
            onSelectDay={date => {
              selectDay(date);
              setPanel(null);
            }}
          />
        </Sheet>
      )}
      {panel === 'voice' && (
        <Sheet title={activeTitle} onClose={() => setPanel(null)}>
          <View style={s.voiceArt}>
            <Icon name="spark" color={Colors.accent} size={54} />
          </View>
          <Text style={s.voicePrompt}>
            {props.commandText || '“How much did I spend today?”'}
          </Text>
          <Text style={s.voiceHint}>
            {props.isRecordingCommand
              ? 'You can close this panel while the conversation continues. Tap Stop to end it.'
              : 'Tap below to start a conversation. Your microphone is used only while a session is active.'}
          </Text>
          <AnimatedPressable
            onPress={
              props.isRecordingCommand
                ? props.stopListening
                : props.startListening
            }
            style={s.primaryButton}
            accessibilityLabel={
              props.isRecordingCommand ? 'Stop conversation' : 'Start talking'
            }
          >
            <Text style={s.primaryText}>
              {props.isRecordingCommand ? 'Stop conversation' : 'Start talking'}
            </Text>
          </AnimatedPressable>
          {props.onStartDailyReview && !props.isRecordingCommand && (
            <AnimatedPressable
              onPress={props.onStartDailyReview}
              style={s.secondaryButton}
              accessibilityLabel="Review today’s spending 1-by-1"
            >
              <Text style={s.secondaryButtonText}>
                Review today’s spending 1-by-1
              </Text>
            </AnimatedPressable>
          )}
        </Sheet>
      )}
      {panel === 'settings' && (
        <Sheet title="Your Jarvis" onClose={() => setPanel(null)}>
          <Text style={s.smallHeading}>Account & Security</Text>
          {props.user && !props.user.isAnonymous ? (
            <View
              style={{
                backgroundColor: '#F0F4EC',
                padding: 16,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: '#D2DCD0',
                marginBottom: 16,
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 4,
                }}
              >
                <Text
                  style={{
                    color: Colors.textPrimary,
                    fontWeight: '700',
                    fontSize: 15,
                  }}
                >
                  {props.user.displayName || 'Authenticated User'}
                </Text>
                <View
                  style={{
                    backgroundColor: Colors.mint,
                    paddingHorizontal: 8,
                    paddingVertical: 2,
                    borderRadius: 10,
                  }}
                >
                  <Text
                    style={{
                      color: Colors.accent,
                      fontSize: 10,
                      fontWeight: '700',
                    }}
                  >
                    SYNCED
                  </Text>
                </View>
              </View>
              {props.user.email && (
                <Text style={{ color: Colors.textSecondary, fontSize: 13, marginTop: 2 }}>
                  {props.user.email}
                </Text>
              )}
              <Text
                style={{
                  color: Colors.accent,
                  fontSize: 11.5,
                  fontWeight: '600',
                  marginTop: 8,
                }}
              >
                🔒 Scoped Private Cloud Active
              </Text>
              <Text style={{ color: Colors.textSecondary, fontSize: 11, marginTop: 2 }}>
                UID: {props.user.uid.slice(0, 14)}...
              </Text>
              <View
                style={{
                  marginTop: 12,
                  padding: 10,
                  backgroundColor: '#FFFFFF',
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: '#E8E8E1',
                }}
              >
                <Text
                  style={{
                    color: Colors.accent,
                    fontSize: 12,
                    fontWeight: '700',
                  }}
                >
                  👫 Couple Spending (Phase 2)
                </Text>
                <Text style={{ color: Colors.textSecondary, fontSize: 11.5, marginTop: 3, lineHeight: 16 }}>
                  Shared spending ledger with your partner will be unlocked in Phase 2.
                </Text>
              </View>
              {props.onSignOut && (
                <AnimatedPressable
                  testID="signout-button"
                  onPress={() => {
                    setPanel(null);
                    props.onSignOut?.();
                  }}
                  style={{
                    marginTop: 14,
                    paddingVertical: 8,
                    alignItems: 'center',
                  }}
                >
                  <Text
                    style={{
                      color: Colors.danger,
                      fontWeight: '700',
                      fontSize: 13,
                    }}
                  >
                    Sign Out
                  </Text>
                </AnimatedPressable>
              )}
            </View>
          ) : (
            <View
              style={{
                backgroundColor: '#F0F4EC',
                padding: 16,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: '#D2DCD0',
                marginBottom: 16,
              }}
            >
              <Text
                style={{
                  color: Colors.textPrimary,
                  fontWeight: '700',
                  fontSize: 14,
                }}
              >
                Guest account
              </Text>
              <Text style={{ color: Colors.textSecondary, fontSize: 12.5, lineHeight: 18, marginTop: 4 }}>
                Sign in with Google to keep your spending if you change phones. Everything you’ve saved as a guest comes with you.
              </Text>
              {props.signInError ? (
                <Text style={s.signInError}>
                  {props.signInError}
                </Text>
              ) : null}
              {props.onSignInRequest && (
                <AnimatedPressable
                  testID="settings-signin-button"
                  onPress={() => props.onSignInRequest?.()}
                  style={{
                    backgroundColor: Colors.accent,
                    paddingVertical: 10,
                    borderRadius: 12,
                    alignItems: 'center',
                    marginTop: 12,
                  }}
                >
                  <Text
                    style={{
                      color: '#FFFFFF',
                      fontWeight: '600',
                      fontSize: 13,
                    }}
                  >
                    Sign in with Google
                  </Text>
                </AnimatedPressable>
              )}
            </View>
          )}

          <AnimatedPressable
            testID="open-privacy-transparency-center"
            onPress={() => setShowPrivacyModal(true)}
            style={{
              backgroundColor: '#FFFFFF',
              borderRadius: 16,
              borderWidth: 1,
              borderColor: '#E8E8E1',
              padding: 14,
              marginBottom: 16,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
            }}
            accessibilityLabel="Privacy and Transparency Center"
          >
            <View
              style={{
                width: 38,
                height: 38,
                borderRadius: 19,
                backgroundColor: Colors.mint,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ fontSize: 18 }}>🛡️</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text
                style={{
                  fontSize: 13.5,
                  fontWeight: '700',
                  color: Colors.textPrimary,
                }}
              >
                Privacy & Transparency Center
              </Text>
              <Text
                style={{
                  fontSize: 11.5,
                  color: Colors.accent,
                  fontWeight: '600',
                  marginTop: 2,
                }}
              >
                100% On-Device · Zero Data Leak
              </Text>
            </View>
            <Icon name="chevronRight" size={16} color="#8B938B" />
          </AnimatedPressable>

          <Text style={s.smallHeading}>Spending capture</Text>
          <Text style={s.deviceDescription}>
            {props.notifPermission === 'authorized'
              ? 'Notification access is enabled. Supported spending alerts are read on your phone.'
              : 'Allow notification access to capture supported spending alerts.'}
          </Text>
          <AnimatedPressable
            onPress={props.onRequestNotifPermission}
            style={s.settingButton}
            accessibilityLabel="Notification settings"
          >
            <Text style={s.link}>Notification settings</Text>
            <Icon name="chevronRight" size={18} />
          </AnimatedPressable>
          <View style={s.tipBox}>
            <Text style={s.tipTitle}>Samsung & Android Battery</Text>
            <Text style={s.tipText}>
              Set Battery to “Unrestricted” in App Info so overnight alerts are not paused by Android or Samsung power management.
            </Text>
          </View>
          <AnimatedPressable
            onPress={handleOpenBatterySettings}
            style={s.settingButton}
            accessibilityLabel="Battery settings"
          >
            <Text style={s.link}>Battery settings (Unrestricted)</Text>
            <Icon name="chevronRight" size={18} />
          </AnimatedPressable>
          <AnimatedPressable
            onPress={handleRebindListener}
            style={s.settingButton}
            accessibilityLabel="Re-connect listener"
          >
            <Text style={s.link}>Re-connect listener</Text>
            <Icon name="refresh" size={18} />
          </AnimatedPressable>
          {rebindStatus && (
            <Text style={s.rebindStatusText}>{rebindStatus}</Text>
          )}
          <Text style={s.smallHeading}>Date & time</Text>
          <Text style={s.deviceDescription}>
            Follows your phone’s timezone. If you travel, expenses near midnight
            may move to another day.
          </Text>
          <Text style={s.smallHeading}>Data status</Text>
          <Text style={s.deviceDescription}>{statusText}</Text>
          <Text style={s.smallHeading}>Session notes</Text>
          <Text style={s.deviceDescription}>
            A scratchpad for this session. Notes are cleared when the app
            restarts.
          </Text>
          <TextInput
            multiline
            value={props.dailyNotes}
            onChangeText={props.setDailyNotes}
            style={s.notes}
            accessibilityLabel="Session notes"
            placeholder="Something to remember…"
            placeholderTextColor={Colors.textSecondary}
          />
        </Sheet>
      )}
      {props.showNotifModal && (
        <Sheet
          title="Capture your spending"
          onClose={() => props.setShowNotifModal(false)}
        >
          <Text style={s.deviceDescription}>
            Allow Jarvis notification access in Android Settings to read
            supported bank spending alerts. Notification extraction happens on
            your phone.
          </Text>
          <View style={s.tipBox}>
            <Text style={s.tipTitle}>Samsung / Android Tip</Text>
            <Text style={s.tipText}>
              Also set Battery to “Unrestricted” in App Info so overnight spending alerts are captured without being put to sleep.
            </Text>
          </View>
          <AnimatedPressable
            style={s.primaryButton}
            onPress={props.onRequestNotifPermission}
            accessibilityLabel="Open notification settings"
          >
            <Text style={s.primaryText}>Open notification settings</Text>
          </AnimatedPressable>
          <AnimatedPressable
            style={s.secondaryButton}
            onPress={handleOpenBatterySettings}
            accessibilityLabel="Open battery settings"
          >
            <Text style={s.secondaryButtonText}>Open battery settings</Text>
          </AnimatedPressable>
          <AnimatedPressable
            style={s.settingButton}
            onPress={() => props.setShowNotifModal(false)}
            accessibilityLabel="Not now"
          >
            <Text style={s.link}>Not now</Text>
          </AnimatedPressable>
        </Sheet>
      )}
      <PrivacyTransparencyModal
        visible={showPrivacyModal}
        onClose={() => setShowPrivacyModal(false)}
      />
    </SafeAreaView>
  );
};
