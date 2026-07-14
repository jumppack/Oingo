/**
 * Auth store using Zustand.
 * Manages authentication state, initializes from Amplify session on mount,
 * and provides sign-in/sign-up/sign-out actions.
 */
import { create } from 'zustand';
import {
  signIn,
  signUp,
  confirmSignUp,
  signOut as amplifySignOut,
  getCurrentUser,
  type SignInInput,
  type SignUpInput,
} from 'aws-amplify/auth';

interface AuthUser {
  userId: string;
  username: string;
}

interface AuthState {
  user: AuthUser | null;
  isAuthenticated: boolean;
  initialized: boolean;

  initialize: () => Promise<void>;
  signIn: (username: string, password: string) => Promise<void>;
  signUp: (username: string, email: string, password: string) => Promise<{ nextStep: string }>;
  confirmSignUp: (username: string, code: string) => Promise<void>;
  signOut: () => Promise<void>;
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  isAuthenticated: false,
  initialized: false,

  initialize: async () => {
    try {
      const user = await getCurrentUser();
      set({ user: { userId: user.userId, username: user.username }, isAuthenticated: true, initialized: true });
    } catch {
      set({ user: null, isAuthenticated: false, initialized: true });
    }
  },

  signIn: async (username: string, password: string) => {
    const input: SignInInput = { username, password };
    await signIn(input);
    const user = await getCurrentUser();
    set({ user: { userId: user.userId, username: user.username }, isAuthenticated: true });
  },

  signUp: async (username: string, email: string, password: string) => {
    const input: SignUpInput = {
      username,
      password,
      options: { userAttributes: { email } },
    };
    const result = await signUp(input);
    return { nextStep: result.nextStep.signUpStep };
  },

  confirmSignUp: async (username: string, code: string) => {
    await confirmSignUp({ username, confirmationCode: code });
  },

  signOut: async () => {
    await amplifySignOut();
    set({ user: null, isAuthenticated: false });
  },
}));
