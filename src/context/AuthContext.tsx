import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase.ts';
import type { AppNotification, UserProfile } from '../shared/types.ts';
import { FIELD_LIMITS } from '../shared/types.ts';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  authReady: boolean;
  isAdmin: boolean;
  notifications: AppNotification[];
  unreadCount: number;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (params: {
    email: string;
    password: string;
    displayName: string;
    campus: string;
  }) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshUserSession: () => Promise<void>;
  saveProfile: (updates: {
    displayName: string;
    campus: string;
    contactPhone?: string;
    onboardingComplete?: boolean;
  }) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [adminAllowlisted, setAdminAllowlisted] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);

  async function ensureUserProfile(fbUser: User, defaults?: { displayName?: string; campus?: string }) {
    const userRef = doc(db, 'users', fbUser.uid);
    const isBootstrapped =
      fbUser.email === BOOTSTRAPPED_ADMIN_EMAIL && fbUser.emailVerified === true;

    try {
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        setProfile(snap.data() as UserProfile);
      } else {
        const displayName = (defaults?.displayName || fbUser.displayName || fbUser.email?.split('@')[0] || 'Campus Member')
          .trim()
          .slice(0, FIELD_LIMITS.displayNameMax);
        const campus = (defaults?.campus || '').trim().slice(0, FIELD_LIMITS.campusMax);
        const newProfile: UserProfile = {
          uid: fbUser.uid,
          displayName,
          email: fbUser.email || '',
          campus,
          photoURL: (fbUser.photoURL || '').slice(0, 500),
          role: isBootstrapped ? 'admin' : 'user',
          onboardingComplete: Boolean(campus),
          contactPhone: '',
        };
        await setDoc(userRef, {
          ...newProfile,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setProfile(newProfile);
      }
    } catch (error) {
      console.error('Failed to initialize user profile:', error);
    }

    // Check admins allowlist record safely
    try {
      const adminSnap = await getDoc(doc(db, 'admins', fbUser.uid));
      setAdminAllowlisted(adminSnap.exists());
    } catch {
      setAdminAllowlisted(false);
    }
  }

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      setUser(fbUser);
      if (fbUser) {
        await ensureUserProfile(fbUser);
      } else {
        setProfile(null);
        setAdminAllowlisted(false);
        setNotifications([]);
      }
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  // Single live listener: recipient-scoped notifications (bounded to 40)
  const uid = user?.uid;
  useEffect(() => {
    if (!authReady || !uid) {
      setNotifications([]);
      return;
    }
    const q = query(
      collection(db, 'notifications'),
      where('recipientId', '==', uid),
      limit(40),
    );
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<AppNotification, 'id'>),
        }));
        rows.sort((a, b) => {
          const toMs = (t: unknown) =>
            t && typeof t === 'object' && 'toMillis' in t && typeof (t as { toMillis: () => number }).toMillis === 'function'
              ? (t as { toMillis: () => number }).toMillis()
              : 0;
          return toMs(b.createdAt) - toMs(a.createdAt);
        });
        setNotifications(rows);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'notifications');
      },
    );
    return unsubscribe;
  }, [authReady, uid]);

  const isAdmin = Boolean(
    user?.emailVerified &&
      (user.email === BOOTSTRAPPED_ADMIN_EMAIL || adminAllowlisted || profile?.role === 'admin'),
  );

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications],
  );

  async function signInWithGoogle() {
    const cred = await signInWithPopup(auth, googleProvider);
    await ensureUserProfile(cred.user);
  }

  async function signInWithEmail(email: string, password: string) {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    await ensureUserProfile(cred.user);
  }

  async function signUpWithEmail(params: {
    email: string;
    password: string;
    displayName: string;
    campus: string;
  }) {
    const cred = await createUserWithEmailAndPassword(auth, params.email.trim(), params.password);
    const cleanName = params.displayName.trim().slice(0, FIELD_LIMITS.displayNameMax);
    if (cleanName) {
      await updateProfile(cred.user, { displayName: cleanName });
    }
    try {
      await sendEmailVerification(cred.user);
    } catch {
      // Verification email may be throttled in dev; user can resend from banner
    }
    await ensureUserProfile(cred.user, {
      displayName: cleanName,
      campus: params.campus,
    });
  }

  async function resendVerificationEmail() {
    if (!auth.currentUser) throw new Error('Not signed in.');
    await sendEmailVerification(auth.currentUser);
  }

  async function refreshUserSession() {
    if (!auth.currentUser) return;
    await reload(auth.currentUser);
    await auth.currentUser.getIdToken(true);
    setUser({ ...auth.currentUser } as User);
  }

  async function saveProfile(updates: {
    displayName: string;
    campus: string;
    contactPhone?: string;
    onboardingComplete?: boolean;
  }) {
    const current = auth.currentUser;
    if (!current) throw new Error('Not signed in.');
    const path = `users/${current.uid}`;
    const cleanName = updates.displayName.trim().slice(0, FIELD_LIMITS.displayNameMax);
    const cleanCampus = updates.campus.trim().slice(0, FIELD_LIMITS.campusMax);
    const cleanPhone = (updates.contactPhone ?? '').trim().slice(0, 40);
    const onboardingComplete = updates.onboardingComplete ?? true;

    try {
      await updateDoc(doc(db, 'users', current.uid), {
        displayName: cleanName,
        campus: cleanCampus,
        contactPhone: cleanPhone,
        onboardingComplete,
        updatedAt: serverTimestamp(),
      });
      if (cleanName && cleanName !== current.displayName) {
        await updateProfile(current, { displayName: cleanName }).catch(() => undefined);
      }
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              displayName: cleanName,
              campus: cleanCampus,
              contactPhone: cleanPhone,
              onboardingComplete,
            }
          : prev,
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  async function logout() {
    await signOut(auth);
    setProfile(null);
    setAdminAllowlisted(false);
    setNotifications([]);
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        authReady,
        isAdmin,
        notifications,
        unreadCount,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        resendVerificationEmail,
        refreshUserSession,
        saveProfile,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
