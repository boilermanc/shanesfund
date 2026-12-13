import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Routes, Route } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Menu } from 'lucide-react';

// Error Boundary to prevent white-screen crashes
class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('App error boundary caught:', error, info);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#EDF6F9] p-6">
          <div className="text-center max-w-md">
            <ShaneMascot expression="sad" className="mx-auto mb-6" />
            <h1 className="text-2xl font-black text-[#006D77] mb-2">Something went wrong</h1>
            <p className="text-sm text-[#83C5BE] mb-6">
              {this.state.error?.message || 'An unexpected error occurred.'}
            </p>
            <button
              onClick={() => window.location.reload()}
              className="px-6 py-3 bg-[#006D77] text-white font-bold rounded-2xl"
            >
              Reload App
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
import { useStore } from './store/useStore';
import { useAuth } from './hooks/useAuth';
import { useNotifications } from './hooks/useNotifications';
import { getUserPools } from './services/pools';
import { supabase } from './lib/supabase';
import { parseJoinCode } from './utils/joinInvite';
import FocusTrap from './components/FocusTrap';
import { getNextDrawDateKey } from './utils/drawSchedule';
import type { DisplayPool } from './types/database';
// Components
import DashboardHeader from './components/DashboardHeader';
import DrawResultsBanner from './components/DrawResultsBanner';
import PoolCarousel from './components/PoolCarousel';
import QuickActions from './components/QuickActions';
import BottomNav from './components/BottomNav';
import PoolList from './components/PoolList';
import TheBoard from './components/TheBoard';
import WealthInsights from './components/WealthInsights';
import ProfileView from './components/ProfileView';
import FriendsView from './components/FriendsView';
import FriendMiniProfile from './components/FriendMiniProfile';
import AcceptFriendModal from './components/AcceptFriendModal';
import type { FriendWithProfile } from './services/friends';
import ShaneMascot from './components/ShaneMascot';
import Onboarding from './components/Onboarding';
import TicketScanner from './components/TicketScanner';
import ManualTicketEntry from './components/ManualTicketEntry';
import CreatePoolWizard from './components/CreatePoolWizard';
import CreateSyndicateModal from './components/CreateSyndicateModal';
import SyndicateDetailView from './components/SyndicateDetailView';
import JoinPoolScreen from './components/JoinPoolScreen';
import SettingsModal from './components/SettingsModal';
import ShaneWinnerAlert from './components/ShaneWinnerAlert';
import ContributionLedger from './components/ContributionLedger';
import SplitReview from './components/SplitReview';
import PoolDetailView from './components/PoolDetailView';
import NotificationBell from './components/NotificationBell';
import NotificationPanel from './components/NotificationPanel';
import SkeletonLoader from './components/SkeletonLoader';
import TopNav from './components/TopNav';
import AppDrawer from './components/AppDrawer';
import Toast from './components/Toast';
import LandingPage from './components/landing/LandingPage';
const SupportPage = React.lazy(() => import('./components/landing/SupportPage'));
const TermsOfService = React.lazy(() => import('./components/landing/TermsOfService'));
const PrivacyPolicy = React.lazy(() => import('./components/landing/PrivacyPolicy'));
const ContactPage = React.lazy(() => import('./components/landing/ContactPage'));
import AdminPage from './components/admin/AdminPage';
// Main App Content (extracted for cleaner routing)
const MainApp: React.FC = () => {
  const { user: authUser, loading: authLoading, session } = useAuth();
  const { user, setUser, sessionVersion } = useStore();
  useEffect(() => {
    if (!authLoading) {
      setUser(authUser);
    } else if (session && session.user.id !== useStore.getState().user?.id) {
      setUser(null);
    }
  }, [authUser, authLoading, session?.user.id, setUser]);

  if (authLoading || authUser?.id !== user?.id) {
    return (
      <div role="status" className="min-h-screen flex flex-col items-center justify-center bg-[#EDF6F9] text-[#006D77]">
        <ShaneMascot className="mb-4" /> Loading…
      </div>
    );
  }
  // Reset all open panels and transient results on identity changes.
  return <SessionApp key={sessionVersion} />;
};

const SessionApp: React.FC = () => {
  const {
    user,
    pools,
    isLoading,
    isOnboarded,
    isAuthenticated,
    showWinnerAlert,
    sessionVersion,
    setPools,
    setLoading,
    setWinnerAlert,
    pendingRequests,
    removeFriend: storeRemoveFriend,
    acceptFriendRequest: storeAcceptFriend,
    declineFriendRequest: storeDeclineFriend,
    fetchFriends,
    fetchPendingRequests,
    signOut,
  } = useStore();
  const [activeTab, setActiveTab] = useState('home');
  // Update document.title based on active tab
  useEffect(() => {
    const titles: Record<string, string> = {
      home: "Dashboard — Shane's Retirement Fund",
      friends: "Friends — Shane's Retirement Fund",
      results: "My Pools — Shane's Retirement Fund",
      insights: "Insights — Shane's Retirement Fund",
      profile: "Profile — Shane's Retirement Fund",
    };
    document.title = titles[activeTab] || "Shane's Retirement Fund";
  }, [activeTab]);
  const [showScanner, setShowScanner] = useState(false);
  const [scannerPoolContext, setScannerPoolContext] = useState<{ id: string; name: string; game_type: 'powerball' | 'mega_millions' } | undefined>();
  const [showManualEntry, setShowManualEntry] = useState(false);
  const [manualEntryGameType, setManualEntryGameType] = useState<'powerball' | 'mega_millions' | undefined>();
  const [manualEntryPoolId, setManualEntryPoolId] = useState<string | undefined>();
  const [showCreatePool, setShowCreatePool] = useState(false);
  const [createPoolGameType, setCreatePoolGameType] = useState<'powerball' | 'mega_millions' | undefined>();
  const [ticketVersion, setTicketVersion] = useState(0);
  const [inviteCode, setInviteCode] = useState<string>();
  const [showJoinPool, setShowJoinPool] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [selectedPoolForLedger, setSelectedPoolForLedger] = useState<{ pool: DisplayPool; drawDate?: string } | null>(null);
  const [reviewDraw, setReviewDraw] = useState<{ poolId: string; drawDate: string } | null>(null);
  const [splitVersion, setSplitVersion] = useState(0);
  const [selectedPoolIdForDetail, setSelectedPoolIdForDetail] = useState<string | null>(null);
  const [showNotifications, setShowNotifications] = useState(false);
  const [selectedFriend, setSelectedFriend] = useState<FriendWithProfile | null>(null);
  const [pendingRequestToReview, setPendingRequestToReview] = useState<FriendWithProfile | null>(null);
  const [showCreateSyndicate, setShowCreateSyndicate] = useState(false);
  const [selectedSyndicateId, setSelectedSyndicateId] = useState<string | null>(null);
  // A tab can stay open through a drawing. Recompute dates at the cutoff
  // and when the browser wakes, without polling the database every minute.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const sync = () => setNow(new Date());
    const timer = window.setInterval(sync, 30_000);
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);
  const nextPbDate = getNextDrawDateKey('powerball', now);
  const nextMmDate = getNextDrawDateKey('mega_millions', now);
  const [jackpots, setJackpots] = useState<Record<string, number>>({});
  const [jackpotUpdatedAt, setJackpotUpdatedAt] = useState<Record<string, string>>({});
  const [winData, setWinData] = useState<Record<string, any> | null>(null);
  const [showDrawer, setShowDrawer] = useState(false);
  const [poolsWithUpcomingTickets, setPoolsWithUpcomingTickets] = useState<Set<string>>(new Set());
  const [drawerPage, setDrawerPage] = useState<'terms' | 'privacy' | 'contact' | null>(null);
  const handleDrawerNavigate = (page: 'profile' | 'terms' | 'privacy' | 'contact') => {
    setShowDrawer(false);
    if (page === 'profile') {
      setActiveTab('profile');
    } else {
      setDrawerPage(page);
    }
  };
  const handleLogout = async () => {
    if (await signOut()) setShowDrawer(false);
  };
  useNotifications(user?.id);
  useEffect(() => {
    if (!isAuthenticated || !isOnboarded) return;
    const handleInvite = () => {
      const code = parseJoinCode(window.location.href);
      if (!code) return;
      setInviteCode(code);
      setShowJoinPool(true);
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    };
    handleInvite();
    window.addEventListener('hashchange', handleInvite);
    return () => window.removeEventListener('hashchange', handleInvite);
  }, [isAuthenticated, isOnboarded]);

  const poolRequest = React.useRef(0);
  // Reusable pool refresh — called on auth and after ticket saves
  const refreshPools = useCallback(async () => {
    if (user?.id) {
      const request = ++poolRequest.current;
      const { data, error } = await getUserPools(user.id);
      const current = useStore.getState();
      if (request !== poolRequest.current || current.sessionVersion !== sessionVersion || current.user?.id !== user.id) return;
      if (data && !error) {
        setPools(data);
      }
    }
  }, [user?.id, sessionVersion, setPools]);

  const refreshTickets = () => {
    setTicketVersion(value => value + 1);
    void refreshPools();
  };
  const closeSplitReview = () => {
    setReviewDraw(null);
    setSplitVersion(value => value + 1);
    void refreshPools();
  };

  const openJoinedPool = (poolId: string) => {
    setShowJoinPool(false);
    setInviteCode(undefined);
    setShowCreatePool(false);
    setCreatePoolGameType(undefined);
    setSelectedPoolIdForDetail(poolId);
    void refreshPools();
  };

  // Load pools when authenticated
  useEffect(() => {
    if (isAuthenticated && user?.id) {
      setLoading(true);
      refreshPools().finally(() => {
        if (useStore.getState().sessionVersion === sessionVersion) setLoading(false);
      });
    }
  }, [isAuthenticated, user?.id, refreshPools, setLoading, sessionVersion]);
  // Upcoming estimates never belong to a completed draw.
  useEffect(() => {
    const fetchJackpots = async () => {
      const { data, error } = await supabase
        .from('jackpot_estimates')
        .select('game_type, amount, updated_at');
      if (error) {
        console.error('Failed to fetch jackpots:', error.message);
        return;
      }
      const draws = data as { game_type: string; amount: number | null; updated_at: string | null }[] | null;
      if (draws) {
        const amountMap: Record<string, number> = {};
        const timeMap: Record<string, string> = {};
        for (const draw of draws) {
          if (!amountMap[draw.game_type] && draw.amount != null) {
            amountMap[draw.game_type] = draw.amount;
            if (draw.updated_at) timeMap[draw.game_type] = draw.updated_at;
          }
        }
        setJackpots(amountMap);
        setJackpotUpdatedAt(timeMap);
      }
    };
    if (isAuthenticated) fetchJackpots();
  }, [isAuthenticated]);
  // Fetch which pools have tickets for the next upcoming draw
  useEffect(() => {
    let cancelled = false;
    const fetchUpcomingTickets = async () => {
      if (pools.length === 0) {
        setPoolsWithUpcomingTickets(new Set());
        return;
      }

      const poolIds = pools.map(p => p.id);

      const { data, error } = await supabase
        .from('tickets')
        .select('pool_id, draw_date, game_type')
        .in('pool_id', poolIds)
        .in('draw_date', [nextPbDate, nextMmDate]);
      if (cancelled) return;

      if (error) {
        console.error('Failed to fetch upcoming tickets:', error.message);
        setPoolsWithUpcomingTickets(new Set());
        return;
      }

      const matchedPoolIds = new Set((data || []).map(t => t.pool_id));
      setPoolsWithUpcomingTickets(matchedPoolIds);
    };

    if (isAuthenticated && pools.length > 0) {
      fetchUpcomingTickets();
    } else {
      setPoolsWithUpcomingTickets(new Set());
    }
    return () => { cancelled = true; };
  }, [isAuthenticated, pools, nextPbDate, nextMmDate]);
  // Transform pools for display components (bridge between old and new types)
  // NOTE: This must be above early returns to maintain consistent hook call order
  const displayPools: DisplayPool[] = useMemo(() => pools.map(pool => ({
    id: pool.id,
    name: pool.name,
    captain_id: pool.captain_id,
    total_jackpot: jackpots[pool.game_type] || 0,
    current_pool_value: Number(pool.total_collected) || 0,
    participants_count: pool.members_count || 0,
    draw_date: pool.game_type === 'powerball' ? nextPbDate : nextMmDate,
    status: pool.status,
    game_type: pool.game_type,
    contribution_amount: Number(pool.contribution_amount ?? 0),
    members_count: pool.members_count || 0,
    total_winnings: Number(pool.total_winnings) || 0,
  })), [pools, jackpots, nextPbDate, nextMmDate]);

  // Filter pools that have at least one ticket entered for the next upcoming draw
  const upcomingPools = useMemo(() => {
    return displayPools.filter(pool => {
      if (pool.status === 'archived') return false;
      return poolsWithUpcomingTickets.has(pool.id);
    });
  }, [displayPools, poolsWithUpcomingTickets]);

  if (!isAuthenticated) {
    return <LandingPage />;
  }
  if (!isOnboarded) {
    return <Onboarding />;
  }
  const renderTabContent = () => {
    switch (activeTab) {
      case 'home':
        return (
          <div className="space-y-12 pb-32 md:pb-12">
            {isLoading ? (
              <SkeletonLoader type="header" />
            ) : (
              <DashboardHeader user={user} totalPoolValue={displayPools.reduce((sum, p) => sum + (p.current_pool_value || 0), 0)} pools={displayPools} jackpotUpdatedAt={jackpotUpdatedAt} />
            )}
            {!isLoading && (
              <DrawResultsBanner pools={pools} onPoolClick={(id) => setSelectedPoolIdForDetail(id)} />
            )}
            <section className="space-y-4">
              {(isLoading || displayPools.length > 0) && (
                <div className="flex justify-between items-end px-2">
                  <div>
                    <h3 className="text-xl font-black text-[#006D77] tracking-tight">Active Pools</h3>
                    <p className="text-[10px] font-black text-[#83C5BE] uppercase tracking-[0.2em]">Draws happening soon</p>
                  </div>
                </div>
              )}
              {isLoading ? (
                <SkeletonLoader type="carousel" />
              ) : upcomingPools.length > 0 ? (
                <PoolCarousel pools={upcomingPools} onJoin={() => setShowJoinPool(true)} onPoolClick={(id) => setSelectedPoolIdForDetail(id)} />
              ) : displayPools.length > 0 ? (
                <div className="bg-white/60 p-6 rounded-[2rem] border border-[#FFDDD2]/50 text-center mx-2">
                  <p className="text-sm font-bold text-[#83C5BE]">No draws coming up in the next few days</p>
                  <p className="text-[10px] text-[#83C5BE]/70 mt-1">Check back soon — your pools will appear here before each draw.</p>
                </div>
              ) : (
                <PoolCarousel pools={[]} onJoin={() => setShowJoinPool(true)} onPoolClick={(id) => setSelectedPoolIdForDetail(id)} />
              )}
            </section>
            {(isLoading || displayPools.length > 0) && (
              <section className="space-y-4 px-2">
                <h3 className="text-xl font-black text-[#006D77] tracking-tight">Pools</h3>
                {isLoading ? (
                  <>
                    <SkeletonLoader type="card" />
                    <SkeletonLoader type="card" />
                  </>
                ) : (
                  <PoolList pools={displayPools} onSelectPool={(pool) => setSelectedPoolIdForDetail(pool.id)} jackpotUpdatedAt={jackpotUpdatedAt} />
                )}
              </section>
            )}
          </div>
        );
      case 'friends':
        return (
          <FriendsView
            onOpenProfile={(friend) => setSelectedFriend(friend)}
            onOpenRequests={() => {
              if (pendingRequests.length > 0) {
                setPendingRequestToReview(pendingRequests[0]);
              }
            }}
            onOpenPool={(id) => setSelectedPoolIdForDetail(id)}
            onOpenSyndicate={(id) => setSelectedSyndicateId(id)}
            onCreateSyndicate={() => setShowCreateSyndicate(true)}
          />
        );
      case 'results':
        return (
          <TheBoard onOpenPool={(id) => setSelectedPoolIdForDetail(id)} onJoinPool={() => setShowJoinPool(true)} />
        );
      case 'insights':
        return <WealthInsights key={splitVersion} />;
      case 'profile':
        return <ProfileView />;
      default:
        return null;
    }
  };
  return (
    <div className="min-h-screen bg-[#EDF6F9]" style={{ minHeight: '100dvh' }}>
      <TopNav
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onScanTicket={() => setShowScanner(true)}
        onCreatePool={() => setShowCreatePool(true)}
        onOpenNotifications={() => setShowNotifications(true)}
        onOpenDrawer={() => setShowDrawer(true)}
        user={user}
      />
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10 safe-area-top">
        <div className="flex justify-between items-center pt-4 sm:pt-6 pb-3 sm:pb-4 md:hidden">
          <div className="flex items-center gap-3">
            <ShaneMascot size="sm" decorative />
            <span className="shane-serif text-lg font-black">Shane's Fund</span>
          </div>
          <div className="flex items-center gap-2">
            <NotificationBell
              onClick={() => setShowNotifications(true)}
              onWinDetected={(notification) => {
                const data = (notification.data || {}) as Record<string, any>;
                setWinData(data);
                setWinnerAlert(true);
              }}
            />
            <button
              onClick={() => setShowDrawer(true)}
              className="p-2 rounded-xl text-[#006D77] hover:bg-[#EDF6F9] transition-all"
              aria-label="Menu"
            >
              <Menu size={22} />
            </button>
          </div>
        </div>
        <div className="md:pt-20">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.2 }}
            >
              {renderTabContent()}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
      <div className="md:hidden">
        <QuickActions
          onScanTicket={() => setShowScanner(true)}
          onCreatePool={() => setShowCreatePool(true)}
          onJoinPool={() => setShowJoinPool(true)}
        />
      </div>
      <div className="md:hidden">
        <BottomNav activeTab={activeTab} setActiveTab={setActiveTab} />
      </div>
      {/* Modals & Overlays */}
      <AnimatePresence>
        {showNotifications && (
          <NotificationPanel
            onClose={() => setShowNotifications(false)}
            onOpenPool={(poolId, drawDate, review) => {
              setShowNotifications(false);
              // A former recipient can still review this drawing without
              // reopening the pool or getting access to its current roster.
              if (drawDate && review) {
                setReviewDraw({ poolId, drawDate });
                return;
              }
              setSelectedPoolIdForDetail(poolId);
              const pool = displayPools.find(item => item.id === poolId);
              if (drawDate && pool) {
                setSelectedPoolForLedger({ pool, drawDate });
              }
            }}
          />
        )}
        {showScanner && (
          <FocusTrap onClose={() => { setShowScanner(false); setScannerPoolContext(undefined); }}>
            <TicketScanner
              onClose={() => { setShowScanner(false); setScannerPoolContext(undefined); refreshTickets(); }}
              pool={scannerPoolContext}
              onCreatePool={scannerPoolContext ? undefined : (gameType?: 'powerball' | 'mega_millions') => { setShowScanner(false); setScannerPoolContext(undefined); setCreatePoolGameType(gameType); setShowCreatePool(true); }}
              onManualEntry={(gameType?: 'powerball' | 'mega_millions') => { setManualEntryPoolId(scannerPoolContext?.id); setManualEntryGameType(gameType ?? scannerPoolContext?.game_type); setShowScanner(false); setScannerPoolContext(undefined); setShowManualEntry(true); }}
            />
          </FocusTrap>
        )}
        {showManualEntry && (
          <FocusTrap onClose={() => { setShowManualEntry(false); setManualEntryGameType(undefined); setManualEntryPoolId(undefined); }}>
            <ManualTicketEntry
              onClose={() => { setShowManualEntry(false); setManualEntryGameType(undefined); setManualEntryPoolId(undefined); refreshTickets(); }}
              onCreatePool={(gameType?: 'powerball' | 'mega_millions') => { setShowManualEntry(false); setManualEntryGameType(undefined); setManualEntryPoolId(undefined); setCreatePoolGameType(gameType); setShowCreatePool(true); }}
              preselectedGameType={manualEntryGameType}
              preselectedPoolId={manualEntryPoolId}
            />
          </FocusTrap>
        )}
        {showCreatePool && (
          <CreatePoolWizard
            onClose={() => { setShowCreatePool(false); setCreatePoolGameType(undefined); }}
            onComplete={openJoinedPool}
            initialGameType={createPoolGameType}
          />
        )}
        {showJoinPool && (
          <JoinPoolScreen
            initialCode={inviteCode}
            onClose={() => { setShowJoinPool(false); setInviteCode(undefined); }}
            onJoined={refreshPools}
            onJoinSuccess={openJoinedPool}
          />
        )}
        {showSettings && (
          <SettingsModal onClose={() => setShowSettings(false)} />
        )}
        {reviewDraw && (
          <FocusTrap onClose={closeSplitReview}>
            <div role="dialog" aria-modal="true" aria-label="Split review" className="fixed inset-0 z-[650] overflow-y-auto bg-[#EDF6F9] text-[#004B53]">
              <div className="max-w-xl mx-auto px-4 pb-12">
                <header className="sticky top-0 z-10 flex items-center justify-between gap-2 bg-[#EDF6F9] pb-3" style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))' }}>
                  <div className="min-w-0">
                    <h2 className="text-xl font-black truncate">{pools.find(p => p.id === reviewDraw.poolId)?.name ?? 'Past pool'}</h2>
                    <p className="text-sm font-bold">{new Date(reviewDraw.drawDate + 'T00:00:00Z').toLocaleDateString('en-US', {
                      month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
                    })} drawing</p>
                  </div>
                  <button className="min-h-11 px-4 bg-white font-bold rounded-xl" onClick={closeSplitReview}>Close</button>
                </header>
                <SplitReview {...reviewDraw} isCaptain={pools.some(p => p.id === reviewDraw.poolId && p.status === 'active' && p.captain_id === user?.id)} />
              </div>
            </div>
          </FocusTrap>
        )}
        {selectedPoolForLedger && (
          <ContributionLedger
            pool={selectedPoolForLedger.pool}
            initialDrawDate={selectedPoolForLedger.drawDate}
            onClose={() => { setSelectedPoolForLedger(null); closeSplitReview(); }}
          />
        )}
        {selectedPoolIdForDetail && !selectedPoolForLedger && (
          <PoolDetailView
            poolId={selectedPoolIdForDetail}
            refreshVersion={ticketVersion}
            onPoolChanged={refreshPools}
            onClose={() => setSelectedPoolIdForDetail(null)}
            onScanTicket={(poolCtx: { id: string; name: string; game_type: 'powerball' | 'mega_millions' }) => {
              setScannerPoolContext(poolCtx);
              setShowScanner(true);
            }}
            onManualEntry={(poolCtx: { id: string; name: string; game_type: 'powerball' | 'mega_millions' }) => { setManualEntryGameType(poolCtx.game_type); setManualEntryPoolId(poolCtx.id); setShowManualEntry(true); }}
            onOpenLedger={(drawDate) => {
              const pool = displayPools.find(p => p.id === selectedPoolIdForDetail);
              if (pool) {
                setSelectedPoolForLedger({ pool, drawDate });
              }
            }}
          />
        )}
        {showCreateSyndicate && (
          <CreateSyndicateModal
            onClose={() => setShowCreateSyndicate(false)}
            onComplete={() => setShowCreateSyndicate(false)}
          />
        )}
        {selectedSyndicateId && (
          <SyndicateDetailView
            syndicateId={selectedSyndicateId}
            onClose={() => setSelectedSyndicateId(null)}
          />
        )}
        {showDrawer && (
          <AppDrawer
            onClose={() => setShowDrawer(false)}
            onNavigate={handleDrawerNavigate}
            onLogout={handleLogout}
            user={user}
          />
        )}
        {drawerPage && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[200] bg-[#EDF6F9] overflow-y-auto"
          >
            <React.Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-8 h-8 border-[3px] border-[#006D77] border-t-transparent rounded-full animate-spin" /></div>}>
              {drawerPage === 'terms' && <TermsOfService onBack={() => setDrawerPage(null)} />}
              {drawerPage === 'privacy' && <PrivacyPolicy onBack={() => setDrawerPage(null)} />}
              {drawerPage === 'contact' && <ContactPage onBack={() => setDrawerPage(null)} />}
            </React.Suspense>
          </motion.div>
        )}
      </AnimatePresence>
      <FriendMiniProfile
        friend={selectedFriend}
        onClose={() => setSelectedFriend(null)}
        onRemoveFriend={async (friendshipId) => {
          if (user?.id) {
            await storeRemoveFriend(friendshipId, user.id);
          }
          setSelectedFriend(null);
        }}
      />
      <AcceptFriendModal
        isVisible={!!pendingRequestToReview}
        friendName={pendingRequestToReview?.displayName || ''}
        friendAvatarUrl={pendingRequestToReview?.avatarUrl}
        onAccept={async () => {
          if (pendingRequestToReview && user?.id) {
            await storeAcceptFriend(pendingRequestToReview.id, user.id);
            // Show next pending request or close
            const remaining = pendingRequests.filter((r) => r.id !== pendingRequestToReview.id);
            setPendingRequestToReview(remaining.length > 0 ? remaining[0] : null);
          }
        }}
        onDecline={async () => {
          if (pendingRequestToReview && user?.id) {
            await storeDeclineFriend(pendingRequestToReview.id, user.id);
            const remaining = pendingRequests.filter((r) => r.id !== pendingRequestToReview.id);
            setPendingRequestToReview(remaining.length > 0 ? remaining[0] : null);
          }
        }}
        onClose={() => setPendingRequestToReview(null)}
      />
      <ShaneWinnerAlert
        isVisible={showWinnerAlert}
        onClose={() => { setWinnerAlert(false); setWinData(null); }}
        prizeAmount={winData?.prize_amount}
        poolName={winData?.pool_name}
        prizeTier={winData?.prize_tier}
      />
      <Toast />
    </div>
  );
};
// App with Routes
const App: React.FC = () => {
  return (
    <ErrorBoundary>
      <Routes>
        <Route path="/admin/*" element={<AdminPage />} />
        <Route path="/donate" element={
          <React.Suspense fallback={<p role="status" className="m-auto">Loading…</p>}>
            <SupportPage />
          </React.Suspense>
        } />
        <Route path="/terms" element={<LandingPage />} />
        <Route path="/privacy" element={<LandingPage />} />
        <Route path="/contact" element={<LandingPage />} />
        <Route path="/about" element={<LandingPage />} />
        <Route path="/*" element={<MainApp />} />
      </Routes>
    </ErrorBoundary>
  );
};
export default App;
