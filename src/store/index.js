import { configureStore } from "@reduxjs/toolkit";
import authReducer, { logout, restoreSession } from "./auth-slice.js";
import { setAuthTokens, setUnauthorizedHandler } from "@/api/http.js";

const AUTH_STORAGE_KEY = "eh_auth_v1";

// This tab's own session wins over the shared one, so a sign-in on another tab
// can't replace who is signed in here (see TAB_USER_KEY in app-store.jsx).
function loadPersistedAuth() {
  try {
    const raw =
      sessionStorage.getItem(AUTH_STORAGE_KEY) || localStorage.getItem(AUTH_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export const store = configureStore({
  reducer: { auth: authReducer },
});

// Boot: rehydrate a previous session before anything renders.
const persisted = loadPersistedAuth();
if (persisted?.authToken) store.dispatch(restoreSession(persisted));

/**
 * Keep the fetch layer's token holder and localStorage in sync with the store.
 * The api module can't read the store directly (thunks import the api), so the
 * tokens are pushed out to it here.
 */
let lastAuth = {};
function syncAuth() {
  const { authToken, sessionToken, user } = store.getState().auth;
  // Members all share the module tokens, so the user has to be compared too —
  // otherwise a member sign-in after the anonymous bootstrap is never saved.
  if (
    authToken === lastAuth.authToken &&
    sessionToken === lastAuth.sessionToken &&
    user === lastAuth.user
  )
    return;
  lastAuth = { authToken, sessionToken, user };

  setAuthTokens({ authToken, sessionToken });
  try {
    if (authToken) {
      const saved = JSON.stringify({ authToken, sessionToken, user });
      localStorage.setItem(AUTH_STORAGE_KEY, saved);
      sessionStorage.setItem(AUTH_STORAGE_KEY, saved);
    } else {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      sessionStorage.removeItem(AUTH_STORAGE_KEY);
    }
  } catch {
    /* ignore quota / private-mode errors */
  }
}

syncAuth();
store.subscribe(syncAuth);

// Any 401/403 from the API drops the session so the app falls back to login.
setUnauthorizedHandler(() => store.dispatch(logout()));
