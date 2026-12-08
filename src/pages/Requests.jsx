import { useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import {
  Inbox,
  Paperclip,
  Mail,
  MessageCircle,
  Phone,
  Send,
  AlertCircle,
  Info,
  Clock,
  Search,
  Eye,
  UserRound,
  Check,
  X,
  SlidersHorizontal,
  MessageSquare,
} from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.jsx";
import { Button } from "@/components/ui/button.jsx";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog.jsx";
import { Input } from "@/components/ui/input.jsx";
import { Label } from "@/components/ui/label.jsx";
import { Textarea } from "@/components/ui/textarea.jsx";
import { useAuth } from "@/hooks/use-auth.js";
import {
  useMyRegNo,
  useOffererRequests,
  useOffererResponseIndex,
  useSeekAttachmentIndex,
  useUsers,
} from "@/hooks/use-p2p.js";
import { parseSeekDetail } from "@/lib/seek-matching.js";
import { sendOffer } from "@/api/p2p.js";
import { OFF_PLATFORM_CONTACT, RESPONSE_DECISION, SPS } from "@/api/config.js";
import PageContainer from "@/components/layout/page-container.jsx";
import { SeekViewerDialog } from "@/components/seek-viewer.jsx";
import { hasId, initials } from "@/lib/utils.js";

function formatWhen(dateValue, timeValue) {
  const d = dateValue ? new Date(dateValue) : null;
  const t = timeValue ? new Date(timeValue) : null;
  if (!d || Number.isNaN(d.getTime())) return "—";
  const day = d.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  if (!t || Number.isNaN(t.getTime())) return day;
  return `${day}, ${t.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`;
}

/** Clock only — the date half of a preferred-contact time carries no meaning. */
function formatTime(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

const topicsOf = (detailText) => parseSeekDetail(detailText).topics;

const STATUS_FILTERS = ["new", "waiting", "accepted", "declined"];

/** Why this seek reached this offerer — see `matchSeekToOfferer`. */
function matchLabel(match) {
  if (match?.reason === "direct") return "Sent to you";
  if (match?.reason === "topic") return `You offer: ${match.sharedTopics.join(", ")}`;
  if (match?.reason === "whole-category") return "You serve this whole category";
  return "Open to the whole category";
}

/**
 * Seeker requests — the offerer's inbox.
 *
 * An offerer sees ONLY the seeks that ask for what they offer, while still
 * open: a topic they offer, a category they serve whole, or a seek sent to them
 * by name. A seek sent to another offerer is never shown. The rule lives in
 * `lib/seek-matching.js`. There is no "show me everything" escape hatch.
 *
 * Responding saves on SP 1905 (accept or decline + a message). The backend
 * emails the seeker from SQL, so Send asks for confirmation first. What this
 * offerer already answered comes back from view 1903.
 */
export default function Requests() {
  const { user } = useAuth();
  const { regNo } = useMyRegNo(user);

  const requests = useOffererRequests({ offererId: regNo, offererName: user?.name });
  const attachments = useSeekAttachmentIndex();
  const seekers = useUsers();

  const [query, setQuery] = useState("");
  // Filters (client, 2026-10-30). "all" = no filter on that field.
  const [sort, setSort] = useState("newest");
  const [categoryFilter, setCategoryFilter] = useState("all");
  // ?seek=<id> — opened from a seeker's profile to jump to one request.
  // ?status=<filter> — opened from a dashboard track-record tile.
  const [params, setParams] = useSearchParams();
  const [statusFilter, setStatusFilter] = useState(() =>
    STATUS_FILTERS.includes(params.get("status")) ? params.get("status") : "all",
  );
  // Mobile: the filters live in a popup so they don't fill half the screen.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const focusId = Number(params.get("seek")) || null;
  const clearFocus = () => {
    const next = new URLSearchParams(params);
    next.delete("seek");
    setParams(next, { replace: true });
  };
  // Arriving on ?seek=<id> opens that request's window straight away.
  const [viewingId, setViewingId] = useState(focusId);
  const [replies, setReplies] = useState({});
  const [sendingId, setSendingId] = useState(null);
  const responses = useOffererResponseIndex({ offererId: regNo, enabled: hasId(regNo) });

  // Newest first from the view, so [0] is this offerer's latest answer.
  const myResponse = useCallback(
    (seekId) => (responses.index.get(seekId) || [])[0] || null,
    [responses.index],
  );

  const seekerById = useMemo(() => {
    const map = new Map();
    for (const u of seekers.data) map.set(u.id, u);
    return map;
  }, [seekers.data]);

  const categoryName = useCallback(
    (id) => requests.categories.find((c) => c.categoryId === id)?.categoryName || `Category ${id}`,
    [requests.categories],
  );



  /** When the request was raised, for sorting; falls back to the ticket number. */
  const raisedTime = (r) => (r.raisedAt || r.raisedOn)?.getTime?.() || 0;

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = requests.data.filter((s) => {
      if (focusId) return s.id === focusId;
      if (categoryFilter !== "all" && s.categoryId !== Number(categoryFilter)) return false;
      if (statusFilter !== "all") {
        const mine = myResponse(s.id);
        if (statusFilter === "new" && mine) return false;
        if (statusFilter === "waiting" && (!mine || mine.decision)) return false;
        if (statusFilter === "accepted" && mine?.decision !== RESPONSE_DECISION.ACCEPT) return false;
        if (statusFilter === "declined" && mine?.decision !== RESPONSE_DECISION.REJECT) return false;
      }
      if (!q) return true;
      const seeker = seekerById.get(s.seekerId);
      return [
        String(s.id),
        s.narration,
        seeker?.name,
        seeker?.city,
        topicsOf(requests.details.get(s.id)),
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
    const dir = sort === "oldest" ? 1 : -1;
    return list.sort((a, b) => dir * (raisedTime(a) - raisedTime(b) || a.id - b.id));
  }, [
    requests.data,
    requests.details,
    query,
    seekerById,
    focusId,
    categoryFilter,
    statusFilter,
    sort,
    myResponse,
  ]);

  const activeFilterCount =
    Number(categoryFilter !== "all") + Number(statusFilter !== "all");
  const filtersOn = activeFilterCount > 0 || sort !== "newest";
  const resetFilters = () => {
    setSort("newest");
    setCategoryFilter("all");
    setStatusFilter("all");
    setQuery("");
  };

  const reloadResponses = responses.reload;
  const sendResponse = useCallback(
    async (seek) => {
      // The details are optional (client, 2026-11-09), but the save needs a
      // message, so a blank box sends this plain line.
      const text = (replies[seek.id] || "").trim() || "I would like to help you with this.";
      if (
        !window.confirm(
          `Send your offer to help with this request?\n\n"${text.slice(0, 200)}${text.length > 200 ? "…" : ""}"\n\n` +
            "The seeker is emailed and can accept or decline it.",
        )
      ) {
        return;
      }

      setSendingId(seek.id);
      try {
        await sendOffer({ seekId: seek.id, offererId: regNo, narration: text });
        setReplies((prev) => ({ ...prev, [seek.id]: "" }));
        setViewingId(null);
        toast.success("Offer sent", {
          description: "The seeker has been emailed. You'll see here when they answer.",
        });
        reloadResponses();
      } catch (err) {
        toast.error(`Offer not sent (SP ${SPS.SAVE_OFFERER_RESPONSE})`, {
          description: err.message,
        });
      } finally {
        setSendingId(null);
      }
    },
    [replies, regNo, reloadResponses],
  );

  const viewing = requests.data.find((s) => s.id === viewingId) || null;

  if (!hasId(regNo)) {
    return (
      <PageContainer>
        <div className="flex items-start gap-2 rounded-lg border p-3">
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <p className="text-xs text-muted-foreground">
            This screen needs a member record. Sign in as an Offerer to see the requests
            in the categories you serve.
          </p>
        </div>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <div className="mb-3">
        <h1 className="text-lg font-bold tracking-tight md:text-xl">Seeker requests</h1>
        <p className="text-xs text-muted-foreground">
          Only open requests that ask for what you offer.
        </p>
      </div>

      {/* What this offerer offers — the answer to "why am I seeing this?" */}
      {requests.categories.length > 0 && (
        <div className="mb-3">
          <p className="mb-1 text-[10px] uppercase tracking-wide text-muted-foreground/70">
            You offer
          </p>
          {/* One line, swipe/scroll sideways — never wraps into a tall block. */}
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:thin]">
            {requests.categories.map((c) => {
              const topicNames = [
                ...(requests.scope.topicsByCategory.get(c.categoryId)?.values() || []),
              ];
              return (
                <span
                  key={c.categoryId}
                  className="shrink-0 whitespace-nowrap rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-medium text-primary"
                >
                  {c.categoryName}
                  {topicNames.length ? `: ${topicNames.join(", ")}` : " (all topics)"}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {focusId ? (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 p-2.5">
          <p className="text-xs text-primary">
            Showing request <span className="font-mono font-semibold">#{focusId}</span> only.
          </p>
          <Button size="sm" variant="ghost" className="ml-auto h-11 md:h-8" onClick={clearFocus}>
            Show all requests
          </Button>
        </div>
      ) : (
        <div className="mb-3 space-y-2">
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="h-11 pl-8 text-base md:h-9 md:text-sm"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search seeker, topic or text…"
              />
            </div>
            <Button
              type="button"
              variant={filtersOn ? "default" : "outline"}
              className="h-11 shrink-0 md:hidden"
              onClick={() => setFiltersOpen(true)}
              aria-label="Filters"
            >
              <SlidersHorizontal className="size-4" />
              Filters
              {activeFilterCount > 0 && ` (${activeFilterCount})`}
            </Button>
          </div>
          <div className="hidden gap-2 md:grid md:grid-cols-3">
            <Select value={sort} onValueChange={setSort}>
              <SelectTrigger className="h-11 md:h-9" aria-label="Sort">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="newest">Newest first</SelectItem>
                <SelectItem value="oldest">Oldest first</SelectItem>
              </SelectContent>
            </Select>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="h-11 md:h-9" aria-label="Your response">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Any status</SelectItem>
                <SelectItem value="new">No offer sent yet</SelectItem>
                <SelectItem value="waiting">Offer sent, waiting</SelectItem>
                <SelectItem value="accepted">Seeker accepted</SelectItem>
                <SelectItem value="declined">Seeker declined</SelectItem>
              </SelectContent>
            </Select>
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="h-11 md:h-9" aria-label="Category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {requests.categories.map((c) => (
                  <SelectItem key={c.categoryId} value={String(c.categoryId)}>
                    {c.categoryName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {(filtersOn || query) && (
            <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
              <SlidersHorizontal className="size-3.5" />
              {rows.length} of {requests.data.length} shown
              <Button size="sm" variant="ghost" className="ml-auto h-11 md:h-7" onClick={resetFilters}>
                Clear filters
              </Button>
            </div>
          )}
        </div>
      )}

      {requests.loading ? (
        <div className="space-y-2">
          <div className="shimmer h-24 rounded-lg" />
          <div className="shimmer h-24 rounded-lg" />
        </div>
      ) : requests.error ? (
        <p className="text-xs text-destructive">{requests.error}</p>
      ) : requests.categoryIds.length === 0 && requests.data.length === 0 ? (
        <div className="flex items-start gap-2 rounded-lg border border-dashed p-3">
          <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <p className="text-[11px] text-muted-foreground">
            You don't serve any categories yet, so there is nothing to show. Add your
            areas of interest on your profile and requests raised against them will
            appear here.
          </p>
        </div>
      ) : rows.length === 0 ? (
        <div className="flex items-start gap-2 rounded-lg border border-dashed p-3">
          <Inbox className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <p className="text-[11px] text-muted-foreground">
            {requests.data.length === 0
              ? "No open requests for what you offer right now."
              : "No request matches these filters."}
          </p>
        </div>
      ) : (
        <ul className="space-y-2">
          {rows.map((s) => {
            const seeker = seekerById.get(s.seekerId);
            const topics = topicsOf(requests.details.get(s.id));
            const atts = attachments.index.get(s.id) || [];

            return (
              <li key={s.id} className="rounded-lg border bg-card p-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold">
                    {initials(seeker?.name || "?")}
                  </span>
                  <Link
                    to={`/member/${s.seekerId}`}
                    className="text-sm font-semibold hover:text-primary hover:underline"
                  >
                    {seeker?.name || `Seeker ${s.seekerId}`}
                  </Link>
                  <span className="font-mono text-[11px] text-muted-foreground">#{s.id}</span>
                  <span className="ml-auto text-[10px] text-muted-foreground">
                    {formatWhen(s.raisedOn, s.raisedAt)}
                  </span>
                </div>

                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                  <span className="rounded-full bg-muted px-2 py-0.5">
                    {categoryName(s.categoryId)}
                  </span>
                  {topics && <span>Topics: {topics}</span>}
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary">
                    {matchLabel(s.match)}
                  </span>
                  {seeker?.city && <span>· {seeker.city}</span>}
                </div>

                <p className="mt-2 whitespace-pre-wrap text-xs">
                  {s.narration || "(no description)"}
                </p>

                {atts.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {atts.map((a, i) => (
                      <a
                        key={a.url}
                        href={a.url}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] text-primary hover:underline"
                      >
                        <Paperclip className="size-2.5" />
                        Attachment {i + 1}
                      </a>
                    ))}
                  </div>
                )}

                {/* How the seeker asked to be reached — the SP will act on this. */}
                <div className="mt-2 flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
                  <Clock className="size-3" />
                  {/* Off-platform contact is switched off: reply on the platform,
                      and don't surface the phone/email an older seek stored. */}
                  {!OFF_PLATFORM_CONTACT && <span>Reply on the platform</span>}
                  {OFF_PLATFORM_CONTACT && <span>Reply via</span>}
                  {OFF_PLATFORM_CONTACT && s.byEmail && (
                    <span className="flex items-center gap-1">
                      <Mail className="size-3" /> {seeker?.email || "email"}
                    </span>
                  )}
                  {OFF_PLATFORM_CONTACT && s.byWhatsapp && (
                    <span className="flex items-center gap-1">
                      <MessageCircle className="size-3" /> WhatsApp {s.callOn}
                    </span>
                  )}
                  {OFF_PLATFORM_CONTACT && s.callOn && !s.byWhatsapp && (
                    <span className="flex items-center gap-1">
                      <Phone className="size-3" /> {s.callOn}
                    </span>
                  )}
                  {OFF_PLATFORM_CONTACT && !s.byEmail && !s.byWhatsapp && !s.callOn && (
                    <span>no preference given</span>
                  )}
                  {(s.preferredWeekDay || s.preferredTime) && (
                    <span>
                      · prefers {[s.preferredWeekDay, formatTime(s.preferredTime)].filter(Boolean).join(" ")}
                    </span>
                  )}
                </div>

                {/* Offer sent: one clear status — no second offer. */}
                {myResponse(s.id) &&
                  (() => {
                    const r = myResponse(s.id);
                    const accepted = r.decision === RESPONSE_DECISION.ACCEPT;
                    const declined = r.decision === RESPONSE_DECISION.REJECT;
                    return (
                      <div
                        className={
                          "mt-2 flex items-start gap-2 rounded-md px-2.5 py-2 text-[11px] " +
                          (accepted
                            ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                            : declined
                              ? "bg-muted text-muted-foreground"
                              : "bg-amber-500/10 text-amber-700 dark:text-amber-400")
                        }
                      >
                        {accepted ? (
                          <Check className="mt-0.5 size-3.5 shrink-0" />
                        ) : declined ? (
                          <X className="mt-0.5 size-3.5 shrink-0" />
                        ) : (
                          <Clock className="mt-0.5 size-3.5 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <p className="font-semibold">
                            {accepted
                              ? "The seeker accepted your offer"
                              : declined
                                ? "The seeker declined your offer"
                                : "Offer sent, waiting for the seeker"}
                            {r.respondedAt &&
                              ` · ${r.respondedAt.toLocaleDateString(undefined, {
                                day: "numeric",
                                month: "short",
                              })}`}
                          </p>
                          {r.narration && (
                            <p className="mt-0.5 line-clamp-2 opacity-90">“{r.narration}”</p>
                          )}
                        </div>
                      </div>
                    );
                  })()}

                {/* Two actions only (client, 2026-11-09). The decision to help
                    is made inside the View request window, so there is no
                    separate "Offer to help" button on the card. */}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Button
                    size="sm"
                    variant={myResponse(s.id) ? "outline" : "default"}
                    className="h-11 md:h-8"
                    onClick={() => setViewingId(s.id)}
                  >
                    <Eye className="size-3.5" /> View request
                  </Button>
                  <Button size="sm" variant="outline" className="h-11 md:h-8" asChild>
                    <Link to={`/member/${s.seekerId}`}>
                      <UserRound className="size-3.5" /> Seeker profile
                    </Link>
                  </Button>
                  <Button size="sm" variant="outline" className="h-11 md:h-8" asChild>
                    <Link to={`/chat/${s.seekerId}?about=${s.id}`}>
                      <MessageSquare className="size-3.5" /> Message
                    </Link>
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-3 flex items-start gap-2 rounded-lg border border-dashed p-3">
        <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <p className="text-[11px] text-muted-foreground">
          You see a request only if it asks for a service you offer, covers a whole
          category you serve, or was sent to you. Open View request to decide whether to
          help. When you offer, the seeker is emailed and can accept or decline it.
        </p>
      </div>

      <Dialog open={filtersOpen} onOpenChange={setFiltersOpen}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Filter requests</DialogTitle>
          </DialogHeader>
          <div className="grid gap-2">
            <Select value={sort} onValueChange={setSort}>
              <SelectTrigger className="h-11 w-full" aria-label="Sort">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="newest">Newest first</SelectItem>
                <SelectItem value="oldest">Oldest first</SelectItem>
              </SelectContent>
            </Select>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="h-11 w-full" aria-label="Your response">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Any status</SelectItem>
                <SelectItem value="new">No offer sent yet</SelectItem>
                <SelectItem value="waiting">Offer sent, waiting</SelectItem>
                <SelectItem value="accepted">Seeker accepted</SelectItem>
                <SelectItem value="declined">Seeker declined</SelectItem>
              </SelectContent>
            </Select>
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="h-11 w-full" aria-label="Category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {requests.categories.map((c) => (
                  <SelectItem key={c.categoryId} value={String(c.categoryId)}>
                    {c.categoryName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter className="gap-2">
            <Button
              variant="ghost"
              className="h-11"
              onClick={resetFilters}
            >
              Clear
            </Button>
            <Button className="h-11" onClick={() => setFiltersOpen(false)}>
              Show {rows.length} request{rows.length === 1 ? "" : "s"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <SeekViewerDialog
        seek={requests.data.find((s) => s.id === viewingId) || null}
        detail={{ topics: topicsOf(requests.details.get(viewingId)) }}
        attachments={attachments.index.get(viewingId) || []}
        seeker={seekerById.get(requests.data.find((s) => s.id === viewingId)?.seekerId)}
        categoryName={categoryName(
          requests.data.find((s) => s.id === viewingId)?.categoryId,
        )}
        open={viewingId !== null}
        onOpenChange={(open) => !open && setViewingId(null)}
      >
        {viewing &&
          (myResponse(viewing.id) ? (
            <p className="text-xs text-muted-foreground">
              {myResponse(viewing.id).decision === RESPONSE_DECISION.ACCEPT
                ? "The seeker accepted your offer to help."
                : myResponse(viewing.id).decision === RESPONSE_DECISION.REJECT
                  ? "The seeker declined your offer to help."
                  : "You offered to help. Waiting for the seeker to answer."}
            </p>
          ) : (
            <div className="space-y-2">
              <Label htmlFor="offer-details" className="text-sm font-semibold">
                Would you like to help with this request?
              </Label>
              <Textarea
                id="offer-details"
                rows={3}
                maxLength={1000}
                className="text-base md:text-sm"
                value={replies[viewing.id] || ""}
                onChange={(e) =>
                  setReplies((prev) => ({ ...prev, [viewing.id]: e.target.value }))
                }
                placeholder="Add some details if you'd like (optional): how you can help, when you're free to talk…"
              />
              <div className="flex flex-wrap justify-end gap-1.5">
                <Button
                  variant="ghost"
                  className="h-11 md:h-9"
                  disabled={sendingId === viewing.id}
                  onClick={() => setViewingId(null)}
                >
                  Not now
                </Button>
                <Button
                  className="h-11 md:h-9"
                  disabled={sendingId === viewing.id}
                  onClick={() => sendResponse(viewing)}
                >
                  <Send className="size-3.5" />
                  {sendingId === viewing.id ? "Sending…" : "Yes, I'll help"}
                </Button>
              </div>
            </div>
          ))}
      </SeekViewerDialog>
    </PageContainer>
  );
}
