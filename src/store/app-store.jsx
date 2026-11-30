import { createContext, useContext, useEffect, useMemo, useReducer } from "react";
import { USERS } from "@/data/users.js";
import { CATEGORIES, buildTopicIndex } from "@/data/categories.js";
import { REVIEWS } from "@/data/reviews.js";
import { CONVERSATIONS } from "@/data/conversations.js";

const STORAGE_KEY = "eh_state_v1";

function seed() {
  return {
    users: USERS,
    categories: CATEGORIES,
    reviews: REVIEWS,
    conversations: CONVERSATIONS,
    currentUserId: null,
  };
}

/**
 * Who is signed in is kept PER TAB (sessionStorage), on top of the shared copy.
 *
 * localStorage is one bucket for every tab, so signing in as a seeker in a
 * second tab used to overwrite the offerer signed in on the first: the next
 * full page load there (refresh, a link opened in a new tab) came back as the
 * seeker (client, 2026-11-09). The tab's own copy now wins; the shared one is
 * only the starting point for a brand-new tab.
 */
const TAB_USER_KEY = "eh_tab_user_v1";

function readTabUser() {
  try {
    const raw = sessionStorage.getItem(TAB_USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** Put this tab's own sign-in back on top of the shared state. */
function withTabUser(state) {
  const tab = readTabUser();
  if (!tab) return state;
  if (!tab.user) return { ...state, currentUserId: null };
  // Another tab may have saved the shared list without this user in it.
  const known = state.users.some((u) => u.id === tab.user.id);
  return {
    ...state,
    users: known
      ? state.users.map((u) => (u.id === tab.user.id ? tab.user : u))
      : [...state.users, tab.user],
    currentUserId: tab.user.id,
  };
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return withTabUser(seed());
    const parsed = JSON.parse(raw);
    // shallow validation
    if (!parsed.users || !parsed.categories) return withTabUser(seed());
    return withTabUser(parsed);
  } catch {
    return seed();
  }
}

function reducer(state, action) {
  switch (action.type) {
    case "LOGIN":
      return { ...state, currentUserId: action.userId };
    case "API_LOGIN": {
      // Upsert the admin identity returned by the tech23 /cpanel/login call so
      // the local-only screens (nav, profile, route guards) have a user object.
      const exists = state.users.some((u) => u.id === action.user.id);
      return {
        ...state,
        users: exists
          ? state.users.map((u) =>
              u.id === action.user.id ? { ...u, ...action.user } : u,
            )
          : [...state.users, action.user],
        currentUserId: action.user.id,
      };
    }
    case "LOGOUT":
      return { ...state, currentUserId: null };
    case "REGISTER":
      return {
        ...state,
        users: [...state.users, action.user],
        currentUserId: action.user.id,
      };
    case "UPDATE_PROFILE":
      return {
        ...state,
        users: state.users.map((u) =>
          u.id === action.userId ? { ...u, ...action.patch } : u,
        ),
      };
    case "ADD_REVIEW": {
      const reviews = [action.review, ...state.reviews];
      // recompute offerer aggregate rating
      const forOfferer = reviews.filter((r) => r.offererId === action.review.offererId);
      const avg = forOfferer.reduce((s, r) => s + r.rating, 0) / forOfferer.length;
      return {
        ...state,
        reviews,
        users: state.users.map((u) =>
          u.id === action.review.offererId
            ? { ...u, rating: Math.round(avg * 10) / 10, reviewsCount: forOfferer.length }
            : u,
        ),
      };
    }
    case "SEND_MESSAGE": {
      const { conversationId, message, participants } = action;
      const exists = state.conversations.find((c) => c.id === conversationId);
      if (exists) {
        return {
          ...state,
          conversations: state.conversations.map((c) =>
            c.id === conversationId ? { ...c, messages: [...c.messages, message] } : c,
          ),
        };
      }
      return {
        ...state,
        conversations: [
          ...state.conversations,
          { id: conversationId, participants, messages: [message] },
        ],
      };
    }
    case "ADD_CATEGORY":
      return { ...state, categories: [...state.categories, action.category] };
    case "ADD_TOPIC":
      return {
        ...state,
        categories: state.categories.map((c) =>
          c.id === action.categoryId
            ? { ...c, topics: [...c.topics, action.topic] }
            : c,
        ),
      };
    case "DELETE_TOPIC":
      return {
        ...state,
        categories: state.categories.map((c) =>
          c.id === action.categoryId
            ? { ...c, topics: c.topics.filter((t) => t.id !== action.topicId) }
            : c,
        ),
      };
    case "DELETE_CATEGORY":
      return {
        ...state,
        categories: state.categories.filter((c) => c.id !== action.categoryId),
      };
    case "RESET":
      return seed();
    default:
      return state;
  }
}

const AppContext = createContext(null);

export function AppProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, null, load);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* ignore quota errors */
    }
    try {
      const user = state.users.find((u) => u.id === state.currentUserId) || null;
      sessionStorage.setItem(TAB_USER_KEY, JSON.stringify({ user }));
    } catch {
      /* ignore quota / private-mode errors */
    }
  }, [state]);

  const value = useMemo(() => {
    const { topics, cats } = buildTopicIndex(state.categories);
    const currentUser = state.users.find((u) => u.id === state.currentUserId) || null;
    return { state, dispatch, currentUser, topicIndex: { topics, cats } };
  }, [state]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used within AppProvider");
  return ctx;
}
