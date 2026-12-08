import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSelector } from "react-redux";
import { selectIsApiAuthenticated } from "@/store/auth-slice.js";
import {
  byTime,
  listConversationsPage,
  listThreadPage,
  mergeConversations,
} from "@/api/chat.js";
import { hasId } from "@/lib/utils.js";

/** How often an open thread / the inbox re-reads its NEWEST page (no push channel exists). */
export const THREAD_POLL_MS = 5000;
export const INBOX_POLL_MS = 20000;

/** Run `fn` every `ms` while the tab is visible, and at once when it becomes visible. */
function useVisiblePoll(fn, ms, enabled) {
  useEffect(() => {
    if (!enabled) return undefined;
    const tick = () => {
      if (document.visibilityState === "visible") fn();
    };
    const timer = setInterval(tick, ms);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [fn, ms, enabled]);
}

const mergeById = (prev, next) => {
  const map = new Map(prev.map((m) => [m.id, m]));
  for (const m of next) map.set(m.id, m);
  return [...map.values()].sort(byTime);
};

/**
 * One thread, paged from the server: the newest 20 on open, 20 older ones per
 * `loadOlder()` (called when the user scrolls to the top). Polling re-reads
 * only the newest page and merges it in. Page boundaries shift as messages
 * arrive, so pages overlap rather than skip — duplicates merge by id.
 */
export function useThread({ me, other, type }) {
  const authed = useSelector(selectIsApiAuthenticated);
  const enabled = authed && hasId(me) && hasId(other);

  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(enabled);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState(null);
  const pageRef = useRef(1);
  const gen = useRef(0); // bumps on thread change — late responses are dropped

  const refresh = useCallback(async () => {
    if (!enabled) return;
    const g = gen.current;
    try {
      const res = await listThreadPage({ me, other, type, page: 1 });
      if (g !== gen.current) return;
      setMessages((prev) => mergeById(prev, res.messages));
      if (pageRef.current === 1) setHasMore(res.hasMore);
      setError(null);
    } catch (err) {
      if (g === gen.current) setError(err.message || "Could not load messages.");
    } finally {
      if (g === gen.current) setLoading(false);
    }
  }, [enabled, me, other, type]);

  useEffect(() => {
    gen.current += 1;
    pageRef.current = 1;
    setMessages([]);
    setHasMore(false);
    setError(null);
    setLoading(enabled);
    refresh();
  }, [refresh, enabled]);

  useVisiblePoll(refresh, THREAD_POLL_MS, enabled);

  const loadOlder = useCallback(async () => {
    if (!enabled || loadingOlder || !hasMore) return;
    const g = gen.current;
    setLoadingOlder(true);
    try {
      const page = pageRef.current + 1;
      const res = await listThreadPage({ me, other, type, page });
      if (g !== gen.current) return;
      pageRef.current = page;
      setMessages((prev) => mergeById(prev, res.messages));
      setHasMore(res.hasMore);
    } catch (err) {
      if (g === gen.current) setError(err.message || "Could not load older messages.");
    } finally {
      if (g === gen.current) setLoadingOlder(false);
    }
  }, [enabled, loadingOlder, hasMore, me, other, type]);

  /** Show a just-sent message before the next poll. */
  const append = useCallback((msg) => setMessages((prev) => mergeById(prev, [msg])), []);

  return { messages, loading, loadingOlder, hasMore, error, loadOlder, append, reload: refresh };
}

/** The member's conversations: newest page polled, older pages on demand. */
export function useConversations(me) {
  const authed = useSelector(selectIsApiAuthenticated);
  const enabled = authed && hasId(me);

  const [pages, setPages] = useState([]); // pages[i] = conversations from page i+1
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(enabled);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const gen = useRef(0);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    const g = gen.current;
    try {
      const res = await listConversationsPage(me, 1);
      if (g !== gen.current) return;
      setPages((prev) => {
        // Only page 1 is loaded → its answer decides whether more exist.
        if (prev.length <= 1) setHasMore(res.hasMore);
        return [res.conversations, ...prev.slice(1)];
      });
      setError(null);
    } catch (err) {
      if (g === gen.current) setError(err.message || "Could not load conversations.");
    } finally {
      if (g === gen.current) setLoading(false);
    }
  }, [enabled, me]);

  useEffect(() => {
    gen.current += 1;
    setPages([]);
    setLoading(enabled);
    refresh();
  }, [refresh, enabled]);

  useVisiblePoll(refresh, INBOX_POLL_MS, enabled);

  const loadMore = useCallback(async () => {
    if (!enabled || loadingMore || !hasMore) return;
    const g = gen.current;
    setLoadingMore(true);
    try {
      const page = pages.length + 1;
      const res = await listConversationsPage(me, page);
      if (g !== gen.current) return;
      setPages((prev) => [...prev, res.conversations]);
      setHasMore(res.hasMore);
    } catch (err) {
      if (g === gen.current) setError(err.message || "Could not load conversations.");
    } finally {
      if (g === gen.current) setLoadingMore(false);
    }
  }, [enabled, loadingMore, hasMore, me, pages.length]);

  const data = useMemo(() => mergeConversations(pages), [pages]);
  return {
    data,
    loading,
    loadingMore,
    hasMore,
    error,
    loadMore,
    reload: refresh,
  };
}
