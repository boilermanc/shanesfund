import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { create } from 'zustand';
import ts from 'typescript';

// Exercise the app code with in-memory session and notification services.
function load(file, dependencies, globals = {}) {
  const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
    },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports, clearTimeout, setTimeout, require: name => dependencies[name], ...globals,
  });
  return exports;
}

const account = id => ({ id, onboarding_completed: true });
const notice = (id, read = false) => ({ id, user_id: 'A', read });
const tick = () => new Promise(resolve => setTimeout(resolve, 5));

function setup({ friends, signOut, notifications } = {}) {
  const events = {};
  const client = {
    unsubscribeFromNotifications() {},
    subscribeToNotifications(_, insert, update, remove) {
      Object.assign(events, { insert, update, remove });
    },
    ...notifications,
  };
  const { useStore } = load('store/useStore.ts', {
    zustand: { create },
    '../services/friends': friends,
    '../services/auth': { signOut },
    '../services/notifications': client,
  });
  useStore.getState().setUser(account('A'));
  return { state: useStore.getState, events };
}

test('session changes clear account data, including alerts, without clearing same-account edits', () => {
  const { state } = setup();
  state().setPools([{ id: 'pool-A' }]);
  state().setNotifications([notice('a')]);
  state().setWinnerAlert(true);
  state().setUser({ ...state().user, display_name: 'Updated' });
  assert.equal(state().pools.length, 1);
  state().setUser(account('B'));
  assert.equal(state().pools.length, 0);
  assert.equal(state().notifications.length, 0);
  assert.equal(state().unreadCount, 0);
  assert.equal(state().showWinnerAlert, false);
  state().setPools([{ id: 'pool-B' }]);
  state().setUser(null);
  assert.equal(state().pools.length, 0);
  assert.equal(state().isAuthenticated, false);
});

test('late requests and stopped listeners cannot repopulate a new session, even for the same account', async () => {
  const response = Promise.withResolvers();
  const { state, events } = setup({
    friends: { getFriends: () => response.promise },
    notifications: {
      fetchNotifications: () => response.promise,
      getUnreadCount: async () => ({ count: 1 }),
    },
  });
  state().startNotificationListener('A');
  const pending = [state().fetchFriends('A'), state().loadNotifications('A')];
  state().logout();
  state().setUser(account('A'));
  events.insert({ new: notice('late') });
  response.resolve({ data: [notice('older')] });
  await Promise.all(pending);
  assert.equal(state().friends.length, 0);
  assert.equal(state().notifications.length, 0);
  assert.equal(state().unreadCount, 0);
});

test('a failed sign-out keeps the local account and offers a retry', async () => {
  let fail = true;
  const { state } = setup({ signOut: async () => ({ error: fail ? { message: 'offline' } : null }) });
  assert.equal(await state().signOut(), false);
  assert.equal(state().user.id, 'A');
  assert.equal(state().toast.type, 'error');
  fail = false;
  assert.equal(await state().signOut(), true);
  assert.equal(state().user, null);
  assert.equal(state().toast, null);
});

test('completing onboarding survives a later edit to the savings goal', () => {
  const { state } = setup();
  state().setUser({ id: 'new', onboarding_completed: false });
  state().setOnboarded(true);
  state().setUser({ ...state().user, savings_goal: 500 });
  assert.equal(state().isOnboarded, true);
  assert.equal(state().user.onboarding_completed, true);
});

test('onboarding advances only after the current profile confirms the update', async () => {
  const { state } = setup();
  state().setUser({ id: 'A', onboarding_completed: false });
  const useStore = Object.assign(state, { getState: state });
  let submit;
  const jsx = (type, props) => {
    if (type === 'button') submit = props.onClick;
  };
  let result;
  const query = {
    update: () => query, eq: () => query, select: () => query, single: async () => result,
  };
  const { default: PayoffStep } = load('components/onboarding/PayoffStep.tsx', {
    react: { useState: value => [value, () => {}], useEffect() {} },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'framer-motion': { motion: {} },
    'lucide-react': {},
    '../ShaneMascot': {},
    '../../store/useStore': { useStore },
    '../../lib/supabase': { supabase: { from: () => query } },
  });
  PayoffStep({ wizardData: {} });
  for (result of [{ error: { message: 'offline' } }, { data: null }, { data: account('B') }]) {
    await submit();
    assert.equal(state().isOnboarded, false);
  }
  result = { data: account('A') };
  await submit();
  assert.equal(state().isOnboarded, true);
});

test('repeated realtime messages preserve the unread total across pages', async () => {
  const page = Array.from({ length: 50 }, (_, index) => notice(index));
  const { state, events } = setup({ notifications: {
    fetchNotifications: async () => ({ data: page }),
    getUnreadCount: async () => ({ count: 134 }),
    markAsRead: async () => ({ error: null }),
  } });
  state().startNotificationListener('A');
  await state().loadNotifications('A');
  events.update({ new: notice(1, true) });
  events.update({ new: notice(1, true) });
  events.insert({ new: notice(1) });
  assert.equal(state().unreadCount, 133);
  assert.equal(state().notifications.length, 50);
  events.insert({ new: notice(51) });
  events.insert({ new: notice(51) });
  assert.equal(state().unreadCount, 134);
  assert.equal(state().notifications.length, 51);
  await state().markNotificationRead(51);
  events.update({ new: notice(51, true) });
  assert.equal(state().unreadCount, 133);
  events.remove({ old: { id: 2 } });
  assert.equal(state().unreadCount, 132);
});

test('a profile response from an earlier session cannot replace a newer account or undo sign-out', async () => {
  const profile = Promise.withResolvers();
  let state, listener, cleanup;
  const react = {
    useEffect(start) { cleanup = start(); },
    useState(initial) {
      state = initial;
      return [state, next => { state = typeof next === 'function' ? next(state) : next; }];
    },
  };
  const supabase = {
    auth: {
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange(callback) {
        listener = callback;
        return { data: { subscription: { unsubscribe() {} } } };
      },
    },
    from: () => ({ select: () => ({ eq: (_, id) => ({
      single: () => id === 'B' ? Promise.reject(new Error('offline')) : profile.promise,
    }) }) }),
  };
  const { useAuth } = load('hooks/useAuth.ts', {
    react,
    '../lib/supabase': { supabase },
    '../services/auth': { constructUserFromAuth: user => ({ id: user.id }) },
  }, { document: { addEventListener() {}, removeEventListener() {} } });
  useAuth();
  assert.equal(listener('SIGNED_IN', { user: account('A') }), undefined);
  await tick();
  listener('SIGNED_IN', { user: account('B') });
  await tick();
  assert.equal(state.user.id, 'B');
  assert.equal(state.session.user.id, 'B');
  listener('USER_UPDATED', { user: { ...account('B'), email: 'updated@example.invalid' } });
  assert.equal(state.session.user.email, 'updated@example.invalid');
  listener('SIGNED_OUT', null);
  profile.resolve({ data: account('A') });
  await tick();
  assert.equal(state.user, null);
  assert.equal(state.session, null);
  cleanup();
});

test('dismissing a draw preview does not hide other pools, accounts or the checked result', async () => {
  const storage = new Map();
  const draw = { draw_date: '2026-12-12', game_type: 'powerball', winning_numbers: [], bonus_number: 1 };
  const pools = ['First', 'Second'].map(name => ({ name, id: name, status: 'active', game_type: draw.game_type }));
  const render = async (id, checked) => {
    let i = 0, first = true;
    const values = [], buttons = [];
    const jsx = (type, props) => {
      if (type === 'button') buttons.push(props);
    };
    const react = {
      useState(initial) {
        const index = i++;
        if (first) values[index] = initial;
        return [values[index], value => {
          values[index] = typeof value === 'function' ? value(values[index]) : value;
        }];
      },
      useEffect(effect) { if (first) effect(); },
    };
    const query = { select: () => query, eq: () => query, data: [] };
    const { default: Banner } = load('components/DrawResultsBanner.tsx', {
      react,
      'react/jsx-runtime': { jsx, jsxs: jsx },
      'framer-motion': { motion: {} },
      'lucide-react': {},
      './ShaneMascot': {},
      '../store/useStore': { useStore: select => select({ user: account(id) }) },
      '../utils/drawSchedule': { getDrawInstant: () => new Date(Date.now() - 10000) },
      '../services/lottery': { getLatestDraws: async () => ({ powerball: draw }), formatDrawDate: String },
      '../services/tickets': { getTicketsByDrawDate: async () => ({ data: [{ checked }] }) },
      '../services/pools': { checkTicketsForDraw: async () => ({ checkedCount: 1, wins: [] }) },
      '../lib/supabase': { supabase: { from: () => query } },
    }, { localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) } });
    Banner({ pools });
    await tick();
    first = false;
    i = 0;
    Banner({ pools });
    return buttons;
  };
  const previews = await render('A', false);
  assert.equal(previews.length, 2);
  previews[0].onClick({ stopPropagation() {} });
  const remaining = await render('A', false);
  assert.equal(remaining.length, 1);
  assert.match(remaining[0]['aria-label'], /Second/);
  assert.equal((await render('B', false)).length, 2);
  assert.equal((await render('A', true)).length, 2);
});

test('admin content disappears on account switch before the new access check completes', async () => {
  const admin = { id: 'A', email: 'a@example.invalid' };
  let user = admin, effect, cleanup, signOut, index;
  const state = [];
  const react = {
    useState(initial) {
      const i = index++;
      if (i === state.length) state.push(initial);
      return [state[i], value => { state[i] = typeof value === 'function' ? value(state[i]) : value; }];
    },
    useEffect(start) { effect = start; },
  };
  const jsx = (type, props) => {
    if (type === 'button' && props.children?.includes?.('Sign out')) signOut = props.onClick;
    return props.children;
  };
  const supabase = {
    auth: { getUser: async () => ({ data: { user } }) },
    from: () => {
      const rows = [{ id: 'admin-row', email: admin.email, role: 'admin', is_active: true }];
      const query = {
        select: () => query, update: () => query,
        eq: (field, value) => { if (rows[0]?.[field] !== value) rows.pop(); return query; },
        maybeSingle: async () => ({ data: rows[0] ?? null }),
      };
      return query;
    },
  };
  const { default: Layout } = load('components/admin/AdminLayout.tsx', {
    react,
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'framer-motion': { motion: {} },
    'lucide-react': {},
    '../../hooks/useAdminTheme': { useAdminTheme: () => ({}), getAdminTheme: () => ({}) },
    '../../hooks/useAuth': { useAuth: () => ({
      session: { user }, signOut: async () => ({ error: { message: 'offline' } }),
    }) },
    '../../lib/supabase': { supabase },
  });
  const render = () => {
    index = 0;
    return JSON.stringify(Layout({ activeSection: 'dashboard', children: 'Private dashboard' }));
  };
  assert.doesNotMatch(render(), /Private dashboard/);
  cleanup = effect();
  await tick();
  assert.match(render(), /Private dashboard/);
  await signOut();
  assert.match(render(), /Could not sign out/);
  user = { id: 'B', email: 'b@example.invalid' };
  assert.doesNotMatch(render(), /Private dashboard/);
  cleanup();
  cleanup = effect();
  await tick();
  assert.match(render(), /Access denied/);
  cleanup();
});
