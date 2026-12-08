import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import {
  AlertCircle,
  ArrowLeft,
  CornerUpLeft,
  Loader2,
  MessagesSquare,
  Search,
  Send,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button.jsx";
import { Input } from "@/components/ui/input.jsx";
import { Textarea } from "@/components/ui/textarea.jsx";
import { UserAvatar } from "@/components/user-avatar.jsx";
import PageContainer from "@/components/layout/page-container.jsx";
import { useAuth } from "@/hooks/use-auth.js";
import { useMyRegNo, useUsers } from "@/hooks/use-p2p.js";
import { useConversations, useThread } from "@/hooks/use-chat.js";
import {
  MAX_CHAT_LENGTH,
  chatTypeFor,
  conversationKey,
  markSeen,
  requestIdOf,
  sendChat,
  unreadCount,
} from "@/api/chat.js";
import { SPS } from "@/api/config.js";
import { getUserByRegNo } from "@/api/p2p.js";
import { cn, hasId } from "@/lib/utils.js";

/* ------------------------------------------------------------- formatting */

const sameDay = (a, b) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

const clock = (ms) =>
  ms ? new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";

function dayLabel(ms) {
  if (!ms) return "Earlier";
  const d = new Date(ms);
  const now = new Date();
  if (sameDay(d, now)) return "Today";
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (sameDay(d, y)) return "Yesterday";
  return d.toLocaleDateString([], {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: d.getFullYear() === now.getFullYear() ? undefined : "numeric",
  });
}

/** List timestamp: clock today, weekday this week, date otherwise. */
function shortWhen(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  const now = new Date();
  if (sameDay(d, now)) return clock(ms);
  if (now - d < 6 * 864e5) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { day: "numeric", month: "short" });
}

const nameOf = (u, id) => u?.displayName || u?.name || `Member #${id}`;
const topicLabel = (type) => {
  const seekId = requestIdOf(type);
  return seekId ? `Request #${seekId}` : "General";
};

/* ------------------------------------------------------------------ page */

/**
 * Messages — real chat on view 1985 / SP 1986, for seekers and offerers alike.
 *
 *  /chat                       conversation list
 *  /chat/:userId               general chat with a member (reg no)
 *  /chat/:userId?about=<seek>  chat about one request — its own thread
 *
 * Threads load the newest 20 messages and 20 more each time the user scrolls
 * to the top; the list and the open thread re-read their newest page on a
 * timer (there is no push channel).
 */
export default function Messages() {
  const { userId } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { regNo: me, loading: meLoading } = useMyRegNo(user);

  const otherId = hasId(userId) ? Number(userId) : null;
  const aboutSeek = Number(params.get("about")) || null;
  const type = chatTypeFor(aboutSeek);

  const users = useUsers({ enabled: hasId(me) });
  const userById = useMemo(() => new Map(users.data.map((u) => [u.id, u])), [users.data]);

  const convos = useConversations(me);

  if (!meLoading && !hasId(me)) {
    return (
      <PageContainer>
        <h1 className="mb-3 text-lg font-bold tracking-tight md:text-2xl">Messages</h1>
        <div className="flex items-start gap-2 rounded-lg border p-3">
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            Messages are between seekers and offerers. Sign in as a member to chat.
          </p>
        </div>
      </PageContainer>
    );
  }

  const open = (c) =>
    navigate(c.seekId ? `/chat/${c.otherId}?about=${c.seekId}` : `/chat/${c.otherId}`);

  return (
    <PageContainer className="flex h-[calc(100dvh-8.5rem)] min-h-[26rem] flex-col md:h-[calc(100dvh-4rem)]">
      <h1 className={cn("mb-3 text-lg font-bold tracking-tight md:text-2xl", otherId && "hidden md:block")}>
        Messages
      </h1>
      <div className="flex min-h-0 flex-1 overflow-hidden rounded-lg border bg-card">
        <ConversationList
          className={cn(otherId ? "hidden md:flex" : "flex")}
          me={me}
          convos={convos}
          userById={userById}
          activeKey={otherId ? `${otherId}|${type}` : null}
          onOpen={open}
        />
        <div className={cn("min-w-0 flex-1 flex-col", otherId ? "flex" : "hidden md:flex")}>
          {otherId ? (
            <Thread
              key={`${otherId}|${type}`}
              me={me}
              otherId={otherId}
              type={type}
              seekId={aboutSeek}
              other={userById.get(otherId)}
              role={user?.role}
              onBack={() => navigate("/chat")}
              onSent={convos.reload}
            />
          ) : (
            <div className="flex flex-1 items-center justify-center p-6 text-center">
              <div>
                <MessagesSquare className="mx-auto mb-2 size-6 text-muted-foreground/50" />
                <p className="text-sm text-muted-foreground">Pick a conversation to read and reply.</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </PageContainer>
  );
}

/* ------------------------------------------------------ conversation list */

function ConversationList({ className, me, convos, userById, activeKey, onOpen }) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const list = useMemo(
    () =>
      q
        ? convos.data.filter((c) =>
            `${nameOf(userById.get(c.otherId), c.otherId)} ${topicLabel(c.type)}`
              .toLowerCase()
              .includes(q),
          )
        : convos.data,
    [convos.data, q, userById],
  );

  return (
    <div className={cn("w-full flex-col border-r md:w-80", className)}>
      <div className="border-b p-2">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name or request…"
            className="h-11 pl-9 text-base md:h-9 md:text-sm"
          />
        </div>
      </div>
      <div className="flex-1 overflow-y-auto scrollbar-thin">
        {convos.loading ? (
          <p className="flex items-center justify-center gap-2 p-6 text-sm text-red-600">
            <Loader2 className="size-4 animate-spin" /> Loading conversations…
          </p>
        ) : convos.error && convos.data.length === 0 ? (
          <p className="p-6 text-center text-sm text-destructive">{convos.error}</p>
        ) : list.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            {q
              ? "No conversation matches that search."
              : "No messages yet. Open a member's profile or a request and tap Message."}
          </p>
        ) : (
          list.map((c) => {
            const other = userById.get(c.otherId);
            const unread = unreadCount(me, c);
            return (
              <button
                key={c.key}
                type="button"
                onClick={() => onOpen(c)}
                className={cn(
                  "flex min-h-16 w-full items-center gap-3 border-b px-3 py-2.5 text-left transition-colors hover:bg-accent cursor-pointer",
                  activeKey === c.key && "bg-accent",
                )}
              >
                <UserAvatar user={{ name: nameOf(other, c.otherId), avatar: other?.avatar }} className="size-10" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">{nameOf(other, c.otherId)}</span>
                    <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                      {shortWhen(c.last.at)}
                    </span>
                  </span>
                  <span className="mt-0.5 flex items-center gap-1.5">
                    <span
                      className={cn(
                        "shrink-0 rounded-full px-1.5 text-[10px] font-medium leading-4",
                        c.seekId ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
                      )}
                    >
                      {topicLabel(c.type)}
                    </span>
                    <span className={cn("truncate text-xs", unread ? "font-medium text-foreground" : "text-muted-foreground")}>
                      {c.last.from === Number(me) && "You: "}
                      {c.last.text}
                    </span>
                    {unread > 0 && (
                      <span className="ml-auto shrink-0 rounded-full bg-primary px-1.5 text-[10px] font-bold leading-4 text-primary-foreground">
                        {unread}
                      </span>
                    )}
                  </span>
                </span>
              </button>
            );
          })
        )}
        {convos.hasMore && !q && (
          <div className="p-2">
            <Button
              variant="ghost"
              className="h-11 w-full md:h-9"
              disabled={convos.loadingMore}
              onClick={convos.loadMore}
            >
              {convos.loadingMore ? <Loader2 className="size-4 animate-spin" /> : null}
              Show older conversations
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- thread */

function Thread({ me, otherId, type, seekId, other: listed, role, onBack, onSent }) {
  const thread = useThread({ me, other: otherId, type });
  const { messages, loadOlder, hasMore, loadingOlder } = thread;
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState(null);
  const [sending, setSending] = useState(false);
  const scroller = useRef(null);
  const topSentinel = useRef(null);
  const inputRef = useRef(null);
  const self = otherId === Number(me);
  // The member list can be slow or fail; look this one member up directly so
  // the header shows a name. Sending is only blocked when the server answers
  // that the member does not exist — a failed lookup never locks the box.
  const [fetched, setFetched] = useState(undefined); // undefined = not checked, null = not found
  useEffect(() => {
    if (listed) return undefined;
    let live = true;
    getUserByRegNo(otherId)
      .then((u) => live && setFetched(u || null))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [listed, otherId]);
  const other = listed || fetched || null;
  const unknown = !listed && fetched === null;
  const name = nameOf(other, otherId);

  // Remember what has been seen, for the unread counts in the list.
  const newest = messages[messages.length - 1];
  useEffect(() => {
    if (newest?.at) markSeen(conversationKey(me, otherId, type), newest.at);
  }, [newest?.at, me, otherId, type]);

  // Scroll handling: stick to the bottom for new messages; when older ones are
  // prepended, keep the view where it was instead of jumping.
  const prevHeight = useRef(0);
  const prevFirst = useRef(null);
  const prevLast = useRef(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || messages.length === 0) return;
    const first = messages[0].id;
    const last = messages[messages.length - 1].id;
    if (prevFirst.current && first !== prevFirst.current && last === prevLast.current) {
      el.scrollTop += el.scrollHeight - prevHeight.current; // older page prepended
    } else if (last !== prevLast.current) {
      const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
      const mine = messages[messages.length - 1].from === Number(me);
      if (!prevLast.current || nearBottom || mine) el.scrollTop = el.scrollHeight;
    }
    prevHeight.current = el.scrollHeight;
    prevFirst.current = first;
    prevLast.current = last;
  }, [messages, me]);

  // Scrolling to the top loads the next 20 older messages.
  useEffect(() => {
    const el = topSentinel.current;
    if (!el || !hasMore) return undefined;
    const io = new IntersectionObserver(
      ([entry]) => entry.isIntersecting && loadOlder(),
      { root: scroller.current, rootMargin: "120px 0px 0px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, loadOlder]);

  const jumpTo = useCallback((id) => {
    const node = scroller.current?.querySelector(`[data-mid="${CSS.escape(id)}"]`);
    if (!node) {
      toast("That message is further up — scroll up to load it.");
      return;
    }
    node.scrollIntoView({ behavior: "smooth", block: "center" });
    node.classList.add("ring-2", "ring-primary/60");
    setTimeout(() => node.classList.remove("ring-2", "ring-primary/60"), 1200);
  }, []);

  const startReply = useCallback((m) => {
    setReplyTo(m);
    inputRef.current?.focus();
  }, []);

  const send = async () => {
    const text = draft.trim();
    if (!text || sending || self || unknown) return;
    setSending(true);
    try {
      const msg = await sendChat({ from: me, to: otherId, type, text, replyTo });
      thread.append(msg);
      setDraft("");
      setReplyTo(null);
      onSent?.();
    } catch (err) {
      toast.error(`Message not sent (SP ${SPS.SAVE_CHAT})`, { description: err.message });
    } finally {
      setSending(false);
    }
  };

  const requestLink =
    seekId && (role === "offerer" ? `/requests?seek=${seekId}` : `/seek-assistance`);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* header */}
      <div className="flex items-center gap-2 border-b p-2">
        <Button
          variant="ghost"
          size="icon"
          className="size-11 shrink-0 md:hidden"
          onClick={onBack}
          aria-label="Back to conversations"
        >
          <ArrowLeft className="size-4" />
        </Button>
        <UserAvatar user={{ name, avatar: other?.avatar }} className="size-9" />
        <div className="min-w-0 flex-1">
          <Link to={`/member/${otherId}`} className="block truncate text-sm font-semibold hover:underline">
            {name}
          </Link>
          <p className="truncate text-[11px] text-muted-foreground">
            {seekId ? (
              <>
                About{" "}
                <Link to={requestLink} className="text-primary hover:underline">
                  request #{seekId}
                </Link>
              </>
            ) : (
              "General chat"
            )}
          </p>
        </div>
      </div>

      {/* messages */}
      <div ref={scroller} className="flex-1 overflow-y-auto scrollbar-thin bg-muted/20 px-2 py-3 md:px-4">
        <div ref={topSentinel} />
        {loadingOlder && (
          <p className="flex items-center justify-center gap-2 pb-2 text-xs text-red-600">
            <Loader2 className="size-3.5 animate-spin" /> Loading older messages…
          </p>
        )}
        {!hasMore && messages.length > 0 && (
          <p className="pb-2 text-center text-[11px] text-muted-foreground">Start of the conversation</p>
        )}
        {thread.loading ? (
          <p className="flex items-center justify-center gap-2 py-8 text-sm text-red-600">
            <Loader2 className="size-4 animate-spin" /> Loading messages…
          </p>
        ) : thread.error && messages.length === 0 ? (
          <p className="py-8 text-center text-sm text-destructive">{thread.error}</p>
        ) : messages.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            {self
              ? "You can't message yourself."
              : unknown
                ? "This member could not be found."
                : `No messages yet. Say hello to ${name.split(" ")[0]}.`}
          </p>
        ) : (
          <MessageList messages={messages} me={Number(me)} otherName={name} onReply={startReply} onJump={jumpTo} />
        )}
      </div>

      {/* composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
        className="border-t p-2"
        style={{ paddingBottom: "max(0.5rem, env(safe-area-inset-bottom))" }}
      >
        {replyTo && (
          <div className="mb-2 flex items-start gap-2 rounded-md border-l-4 border-primary bg-muted/60 px-2 py-1.5">
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold text-primary">
                Replying to {replyTo.from === Number(me) ? "yourself" : name}
              </p>
              <p className="truncate text-xs text-muted-foreground">{replyTo.text}</p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-11 shrink-0 md:size-8"
              onClick={() => setReplyTo(null)}
              aria-label="Cancel reply"
            >
              <X className="size-4" />
            </Button>
          </div>
        )}
        <div className="flex items-end gap-2">
          <Textarea
            ref={inputRef}
            rows={1}
            value={draft}
            maxLength={MAX_CHAT_LENGTH}
            disabled={self || unknown}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends on a keyboard; Shift+Enter is a new line.
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            placeholder={`Message ${name.split(" ")[0]}…`}
            className="max-h-32 min-h-11 flex-1 resize-none text-base md:min-h-10 md:text-sm"
          />
          <Button
            type="submit"
            size="icon"
            className="size-11 shrink-0"
            disabled={!draft.trim() || sending || self || unknown}
            aria-label="Send"
          >
            {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          </Button>
        </div>
      </form>
    </div>
  );
}

/** Day separators + bubbles. Memoised so typing in the composer doesn't re-render it. */
const MessageList = memo(function MessageList({ messages, me, otherName, onReply, onJump }) {
  return (
    <div className="space-y-1.5">
      {messages.map((m, i) => {
        const mine = m.from === me;
        const day = dayLabel(m.at);
        const showDay = i === 0 || day !== dayLabel(messages[i - 1].at);
        return (
          <div key={m.id}>
            {showDay && (
              <div className="my-3 flex justify-center">
                <span className="rounded-full bg-muted px-2.5 py-0.5 text-[11px] text-muted-foreground">
                  {day}
                </span>
              </div>
            )}
            <div className={cn("flex items-center gap-0.5", mine ? "flex-row-reverse" : "flex-row")}>
              <div
                data-mid={m.id}
                className={cn(
                  "max-w-[80%] rounded-2xl px-3 py-1.5 text-sm shadow-sm transition-shadow md:max-w-[70%]",
                  mine ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm bg-card",
                )}
              >
                {m.replyTo && (
                  <button
                    type="button"
                    onClick={() => onJump(m.replyTo.id)}
                    className={cn(
                      "mb-1 block w-full rounded-md border-l-2 px-2 py-1 text-left text-xs cursor-pointer",
                      mine
                        ? "border-primary-foreground/70 bg-primary-foreground/15"
                        : "border-primary bg-muted",
                    )}
                  >
                    <span className="block font-semibold">
                      {m.replyTo.from === me ? "You" : otherName}
                    </span>
                    <span className="line-clamp-2 opacity-80">{m.replyTo.text}</span>
                  </button>
                )}
                <p className="whitespace-pre-wrap break-words">{m.text}</p>
                <p
                  className={cn(
                    "mt-0.5 text-right text-[10px]",
                    mine ? "text-primary-foreground/70" : "text-muted-foreground",
                  )}
                  title={m.at ? new Date(m.at).toLocaleString() : undefined}
                >
                  {clock(m.at)}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-11 shrink-0 text-muted-foreground/70 md:size-8"
                onClick={() => onReply(m)}
                aria-label="Reply"
              >
                <CornerUpLeft className="size-4" />
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  );
});
