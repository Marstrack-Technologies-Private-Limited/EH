import { useCallback } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useApp } from "@/store/app-store.jsx";
import {
  clearAuthError,
  login as apiLogin,
  logout as apiLogout,
  selectAuth,
} from "@/store/auth-slice.js";
import { saveUser, addUserCategory, addUserTopic, emailInUse } from "@/api/p2p.js";
import { normalizeEmail } from "@/lib/validation.js";
import { setLevels, setOverall } from "@/lib/proficiency-store.js";
import { LOGIN_MODE, USER_TYPE } from "@/api/config.js";

/** localStorage key a signing-out tab writes; other tabs listen for it. */
export const SIGN_OUT_KEY = "eh_sign_out_v1";

let idCounter = 0;
function makeId(prefix) {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}${idCounter}`;
}

/** Map the app's seeker/offerer role onto OM_USER_SEEKER_GUIDANCE_ALL. */
function toUserType(role) {
  if (role === "offerer") return USER_TYPE.OFFERER;
  if (role === "admin") return USER_TYPE.ALL;
  return USER_TYPE.SEEKER;
}

/**
 * Persist a member's chosen topics, plus the distinct categories those topics
 * belong to, through SPs 1705 and 1702.
 *
 * The categories are de-duplicated first: those SPs do not de-duplicate, so
 * sending the same (user, category) pair twice inserts two rows.
 */
async function saveInterests(userId, topics = []) {
  const categoryIds = [
    ...new Set(topics.map((t) => Number(t.categoryId)).filter(Boolean)),
  ];
  const topicIds = [...new Set(topics.map((t) => Number(t.topicId)).filter(Boolean))];

  await Promise.all([
    ...categoryIds.map((id) => addUserCategory(userId, id)),
    ...topicIds.map((id) => addUserTopic(userId, id)),
  ]);
}

/**
 * Auth surface. The demo accounts still resolve against the local store; real
 * credentials go to the tech23 /cpanel/login endpoint and the returned tokens
 * live in redux (see store/auth-slice.js).
 */
export function useAuth() {
  const { state, dispatch, currentUser } = useApp();
  const reduxDispatch = useDispatch();
  const api = useSelector(selectAuth);

  /**
   * Sign in through the backend in one of the three modes.
   *
   * - ADMIN   → POST /cpanel/login
   * - SEEKER  → matched against MTVWUSERMASTER as a SEEKER
   * - OFFERER → matched against MTVWUSERMASTER as an OFFERER
   *
   * Tokens land in redux; the identity is mirrored into the local store so the
   * app shell, nav and route guards have a user object to work with.
   */
  const login = useCallback(
    async (email, password, mode = LOGIN_MODE.SEEKER) => {
      const action = await reduxDispatch(
        apiLogin({ email: String(email).trim(), password, mode }),
      );
      if (apiLogin.rejected.match(action)) {
        return { ok: false, error: action.payload || "Login failed." };
      }

      const { user: apiUser } = action.payload;
      const localUser = {
        // The role is part of the id: an account that may sign in as either
        // seeker or offerer must not share one local record across both.
        id: `api_${apiUser.role}_${apiUser.email || apiUser.userCode}`,
        // The display name is what the member chose to be shown as (FT-045).
        name: apiUser.displayName || apiUser.userCode || apiUser.email,
        email: apiUser.email,
        regNo: apiUser.regNo ?? null,
        role: apiUser.role,
        avatar: apiUser.photo || null,
        country: apiUser.country || "",
        city: apiUser.city || "",
        bio: apiUser.role === "offerer" ? apiUser.info || "" : "",
        problem: apiUser.role === "seeker" ? apiUser.info || "" : "",
        online: true,
        lastActive: Date.now(),
        topics: [],
        rating: 0,
        reviewsCount: 0,
        joinedAt: Date.now(),
      };
      dispatch({ type: "API_LOGIN", user: localUser });
      return { ok: true, user: localUser, api: apiUser };
    },
    [reduxDispatch, dispatch],
  );

  const signedInId = currentUser?.id;
  const logout = useCallback(
    ({ broadcast = true } = {}) => {
      // Tell the other tabs signed in as this member to sign out too (FT-029).
      // Each tab keeps its own sign-in, so without this a duplicated tab stayed in.
      if (broadcast && signedInId) {
        try {
          localStorage.setItem(
            SIGN_OUT_KEY,
            JSON.stringify({ id: signedInId, at: Date.now() }),
          );
        } catch {
          /* private mode — this tab still signs out */
        }
      }
      dispatch({ type: "LOGOUT" });
      reduxDispatch(apiLogout());
    },
    [signedInId, dispatch, reduxDispatch],
  );

  const register = useCallback(
    (data) => {
      const email = String(data.email).toLowerCase().trim();
      if (state.users.some((u) => u.email.toLowerCase() === email))
        return { ok: false, error: "An account with that email already exists." };
      const user = {
        id: makeId("u"),
        avatar: null,
        online: true,
        lastActive: Date.now(),
        rating: 0,
        reviewsCount: 0,
        joinedAt: Date.now(),
        topics: [],
        ...data,
        email,
      };
      dispatch({ type: "REGISTER", user });
      return { ok: true, user };
    },
    [state.users, dispatch],
  );

  /**
   * Register through MT_INSERT_USER_MASTER (SP 1701), then mirror the account
   * locally. Pass regNo 0 for a new user; an existing reg no updates it.
   */
  const registerWithApi = useCallback(
    async (data) => {
      // SP 1701 accepts a second account on the same email, so check first.
      // Kept vague on purpose: it says nothing else about the existing account.
      try {
        if (await emailInUse(data.email)) {
          return {
            ok: false,
            field: "email",
            error: "That email is already registered. Sign in instead.",
          };
        }
      } catch (err) {
        return {
          ok: false,
          error: `Could not check the email (view 1699): ${err.message || "try again"}`,
        };
      }

      let saved;
      try {
        saved = await saveUser({
          regNo: data.regNo ?? 0,
          name: data.name,
          email: normalizeEmail(data.email),
          password: data.password,
          userType: toUserType(data.role),
          country: data.country,
          city: data.city,
          personalInformation: data.role === "offerer" ? data.bio : data.problem,
          dob: data.dob || "",
          active: true,
          displayName: data.displayName || "",
          photo: data.photo || "",
          privacyLevel: data.privacyLevel || "",
          // Never self-declared: only a verification SP may set these.
          emailVerified: false,
          phoneVerified: false,
        });
      } catch (err) {
        return { ok: false, error: err.message || "Could not create the account." };
      }

      // Interests are separate objects (SPs 1702 / 1705), saved once the member
      // has a registration number. The account already exists at this point, so
      // a failure here is reported but does not undo the sign-up.
      let interestsError = null;
      if (saved.id && data.topics?.length) {
        try {
          await saveInterests(saved.id, data.topics);
        } catch (err) {
          interestsError = err.message || "Your interests could not be saved.";
        }
      }

      // Proficiency has no home on the backend yet — SP 1705 501s on every
      // extra parameter tried — so an offerer's levels are kept on the device.
      // See src/lib/proficiency-store.js and PENDING-BACKEND.md § Proficiency.
      if (saved.id !== null && saved.id !== undefined && data.role === "offerer") {
        if (data.proficiency) setOverall(saved.id, data.proficiency);
        setLevels(
          saved.id,
          Object.fromEntries(
            (data.topics || [])
              .filter((t) => t.rating != null)
              .map((t) => [t.topicId, t.rating]),
          ),
        );
      }

      const local = register({ ...data, regNo: saved.id });
      return local.ok ? { ...local, savedId: saved.id, interestsError } : local;
    },
    [register],
  );

  const updateProfile = useCallback(
    (patch) => {
      if (!currentUser) return;
      dispatch({ type: "UPDATE_PROFILE", userId: currentUser.id, patch });
    },
    [currentUser, dispatch],
  );

  const clearApiError = useCallback(
    () => reduxDispatch(clearAuthError()),
    [reduxDispatch],
  );

  return {
    user: currentUser,
    isAuthenticated: !!currentUser,
    login,
    logout,
    register,
    registerWithApi,
    updateProfile,
    // API session
    apiUser: api.user,
    apiStatus: api.status,
    apiError: api.error,
    isApiAuthenticated: Boolean(api.authToken),
    clearApiError,
  };
}
