import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { constructUserFromAuth, signOut } from '../services/auth';
import type { User } from '../types/database';
import type { Session } from '@supabase/supabase-js';

interface AuthState {
  user: User | null;
  session: Session | null;
  loading: boolean;
  error: string | null;
}

const signedOut: AuthState = { user: null, session: null, loading: false, error: null };

async function withTimeout<T>(request: PromiseLike<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Request timed out')), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export const useAuth = () => {
  const [authState, setAuthState] = useState<AuthState>({ ...signedOut, loading: true });

  useEffect(() => {
    let mounted = true;
    let revision = 0;
    let currentId: string | undefined;
    let retryProfile = false;
    let profileTimer: ReturnType<typeof setTimeout> | undefined;

    const applySession = (session: Session | null, refresh = false) => {
      if (!mounted) return;
      if (!session) {
        ++revision;
        currentId = undefined;
        clearTimeout(profileTimer);
        setAuthState(signedOut);
        return;
      }

      const id = session.user.id;
      const sameAccount = id === currentId;
      if (sameAccount && !refresh && !retryProfile) {
        setAuthState(previous => ({ ...previous, session }));
        return;
      }

      currentId = id;
      retryProfile = false;
      const request = ++revision;
      setAuthState(previous => sameAccount
        ? { ...previous, session }
        : { ...signedOut, loading: true, session });

      // Supabase invokes auth callbacks while holding its session lock. Start
      // profile reads after it releases the lock, and discard obsolete results.
      clearTimeout(profileTimer);
      profileTimer = setTimeout(async () => {
        try {
          const { data, error } = await withTimeout(
            supabase.from('users').select('*').eq('id', id).single(), 10000
          );
          if (error || !data || data.id !== id) throw new Error('Profile unavailable');
          if (!mounted || request !== revision) return;
          setAuthState(previous => ({ ...previous, user: data, loading: false, error: null }));
        } catch {
          if (!mounted || request !== revision) return;
          retryProfile = true;
          setAuthState(previous => ({
            ...previous,
            user: previous.user?.id === id ? previous.user : constructUserFromAuth(session.user),
            loading: false,
            error: 'Could not load your profile.',
          }));
        }
      }, 0);
    };

    const checkSession = async () => {
      const request = revision;
      try {
        const { data, error } = await withTimeout(supabase.auth.getSession(), 15000);
        if (!mounted || request !== revision) return;
        if (error) throw error;
        applySession(data.session);
      } catch {
        if (!mounted || request !== revision) return;
        setAuthState(previous => ({ ...previous, loading: false, error: 'Could not verify your session.' }));
      }
    };

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'INITIAL_SESSION' && revision !== 0) return;
      applySession(event === 'SIGNED_OUT' ? null : session, event === 'USER_UPDATED');
    });
    void checkSession();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') void checkSession();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      mounted = false;
      clearTimeout(profileTimer);
      subscription.unsubscribe();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  return { ...authState, signOut };
};

export default useAuth;
