import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams, Link } from "react-router-dom";
import { toast } from "sonner";
import {
  Send,
  Paperclip,
  X,
  AlertCircle,
  Users,
  User as UserIcon,
  Layers,
  Info,
  Ticket,
  Mail,
  MessageCircle,
  Phone,
  Eye,
  Pencil,
  Trash2,
  Star,
  CheckCircle2,
  Check,
  Inbox,
  Plus,
  MessageSquare,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog.jsx";
import { Button } from "@/components/ui/button.jsx";
import { Label } from "@/components/ui/label.jsx";
import { Textarea } from "@/components/ui/textarea.jsx";
import { Input } from "@/components/ui/input.jsx";
import { CheckList } from "@/components/ui/check-list.jsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.jsx";
import { useAuth } from "@/hooks/use-auth.js";
import { useOffererMatches } from "@/hooks/use-offerer-matches.js";
import {
  useCategories,
  useMyRegNo,
  useSeekAttachmentIndex,
  useSeekDetailIndex,
  useSeeks,
  useTopics,
  useOffererResponseIndex,
  useRatings,
  useUserCategories,
  useUserTopics,
  useUsers,
} from "@/hooks/use-p2p.js";
import {
  deleteSeekAttachment,
  answerOffer,
  getUserByRegNo,
  isImageFile,
  latestPerOfferer,
  pendingReplyCount,
  saveSeek,
  saveSeekAttachment,
  saveSeekDetail,
} from "@/api/p2p.js";
import { uploadFile } from "@/api/http.js";
import { OFF_PLATFORM_CONTACT, RESPONSE_DECISION, USER_TYPE, WEEK_DAYS } from "@/api/config.js";
import { RateOffererDialog } from "@/components/rate-offerer-dialog.jsx";
import PageContainer from "@/components/layout/page-container.jsx";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs.jsx";
import { SeekViewerDialog } from "@/components/seek-viewer.jsx";
import { cn, hasId } from "@/lib/utils.js";
import { composeSeekDetail, parseSeekDetail } from "@/lib/seek-matching.js";

/** Who the request goes to. */
const AUDIENCE = {
  OFFERER: "OFFERER",
  CATEGORY: "CATEGORY",
  TOPICS: "TOPICS",
};

/**
 * Combine a wall-clock time with today's date.
 *
 * @OT_SEEKER_REQUIRED_TO_BE_CONTACTED_PREFERRED_TIME is a DATETIME, but the
 * spec pairs it with a separate weekday dropdown — so the date half carries no
 * meaning and only the clock is asked for. Anchoring to today keeps the value
 * valid without inventing a date the seeker never chose.
 */
function timeToDateTime(hhmm) {
  if (!hhmm) return "";
  const [h, m] = String(hhmm).split(":");
  const d = new Date();
  d.setHours(Number(h) || 0, Number(m) || 0, 0, 0);
  return d;
}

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

/**
 * The single detail line a seek is allowed (SP 1822 upserts on the seek id) —
 * topics and the chosen offerer, labelled. Composed and parsed in
 * `lib/seek-matching.js`, which is also what decides which offerers see it.
 */
const parseProblems = parseSeekDetail;

/** A stored DATETIME back into the "HH:MM" an <input type="time"> wants. */
function toTimeInput(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** Last path segment of an S3 URL, for a short label. */
function fileLabel(url, i) {
  const tail = String(url).split("/").pop() || "";
  return tail ? `File ${i + 1} (${tail.slice(0, 8)}…)` : `File ${i + 1}`;
}

/**
 * Seek Assistance — the seeker's enquiry, saved as the first ticket.
 *
 * Live objects: view 1704 prefills the seeker's topics, 1699 lists offerers,
 * 1690 the categories, 1819 reserves the ticket number, SP 1821 saves the
 * header, SP 1822 the detail line, and views 1818 / 1820 read both back.
 *
 * Submit writes twice — the header first, because SP 1822 is keyed on the id
 * the header call returns. A failed detail write is reported without losing
 * the ticket, since the header is already committed by then.
 *
 * Files upload to the platform's file service (see FILE_UPLOAD_URL), then the
 * returned URL is linked to the seek with SP 1826 (documents) or 1827 (images)
 * and read back from views 1824 / 1825. Uploads run before the header so a
 * failed upload aborts the whole submit rather than leaving a ticket that
 * claims attachments it does not have.
 *
 * Neither attachment *delete* is usable yet, so the list is add-only — see the
 * note on DELETE_SEEK_DOCUMENT in config.js.
 */
export default function SeekAssistance() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const { regNo } = useMyRegNo(user);

  const offererParam = params.get("offerer");
  // Always one offerer for a new request (client, 2026-11-07).
  const [audience, setAudience] = useState(AUDIENCE.OFFERER);

  const myTopics = useUserTopics({ userId: regNo });
  const allTopics = useTopics();
  const myAreas = useUserCategories({ userId: regNo });
  const categories = useCategories();
  const offerers = useUsers({
    type: USER_TYPE.OFFERER,
    orderBy: "OM_USER_NAME",
    sortDir: "ASC",
  });
  // The picker offers matched offerers only — the same rule as Find Offerers,
  // best match first (client, 2026-12-06). Not the whole member list.
  const matches = useOffererMatches(user);
  const seeks = useSeeks({ seekerId: regNo });
  const seekDetails = useSeekDetailIndex();
  const seekAttachments = useSeekAttachmentIndex();
  const responses = useOffererResponseIndex();
  // Requests with a reply waiting for the seeker — badged on the card and the
  // tab so a reply can't go unnoticed (client, 2026-11-07).
  const newReplySeekIds = useMemo(
    () =>
      new Set(
        seeks.data
          .filter((s) => pendingReplyCount(responses.index.get(s.id)) > 0)
          .map((s) => s.id),
      ),
    [seeks.data, responses.index],
  );
  const myRatings = useRatings({ seekerId: regNo });
  // { seekId, offerer } while the rating dialog is open.
  const [rating, setRating] = useState(null);

  const [targetOfferer, setTargetOfferer] = useState(null);
  const [pickedCategoryIds, setPickedCategoryIds] = useState(null);
  const [categoryTouched, setCategoryTouched] = useState(false);
  const [selectedTopicIds, setSelectedTopicIds] = useState(null);
  // "Request a service" popup — ticks are drafted here and applied on Done.
  const [pickerOpen, setPickerOpen] = useState(false);
  const [draftTopicIds, setDraftTopicIds] = useState(new Set());
  const [issue, setIssue] = useState("");
  const [byEmail, setByEmail] = useState(true);
  const [byWhatsapp, setByWhatsapp] = useState(false);
  const [byCall, setByCall] = useState(false);
  const [phone, setPhone] = useState("");
  const [preferredTime, setPreferredTime] = useState("");
  const [preferredWeekDay, setPreferredWeekDay] = useState("");
  const [files, setFiles] = useState([]);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [viewingId, setViewingId] = useState(null);
  // ?tab=list opens straight on "My requests" (linked from the seeker Dashboard).
  const [tab, setTab] = useState(params.get("tab") === "list" ? "list" : "raise");
  // When set, Submit updates this ticket instead of raising a new one. The
  // original date/time ride along so an edit does not silently re-stamp when
  // the request was raised.
  const [editing, setEditing] = useState(null);
  const [removingUrl, setRemovingUrl] = useState(null);

  // Resolve the offerer named in the query string.
  useEffect(() => {
    if (!offererParam) return;
    let cancelled = false;
    getUserByRegNo(Number(offererParam))
      .then((row) => {
        if (!cancelled && row) setTargetOfferer(row);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [offererParam]);

  const offererChoices = useMemo(() => {
    const list = matches.rows
      .filter((r) => r.isMatch)
      .sort((a, b) => b.score - a.score)
      .map((r) => ({ offerer: r.offerer, score: r.score }));
    // An offerer picked on Find Offerers, or already on the request being
    // edited, stays selectable even when they are not a match.
    if (targetOfferer && !list.some((c) => c.offerer.id === targetOfferer.id))
      list.unshift({ offerer: targetOfferer, score: null });
    return list;
  }, [matches.rows, targetOfferer]);

  const chosen = useMemo(() => selectedTopicIds ?? new Set(), [selectedTopicIds]);

  /**
   * Every service the seeker can request: all topics in active categories
   * (view 1693), with their own saved topics flagged and listed first.
   *
   * Nothing is pre-ticked (client, 2026-10-30): a seeker asking for one thing
   * must not have every saved interest sent along with it. Falls back to their
   * saved topics if the full list can't be read.
   */
  const topicPool = useMemo(() => {
    const mine = new Set(myTopics.data.map((t) => t.topicId));
    const activeCats = new Set(categories.data.filter((c) => c.active).map((c) => c.id));
    const source = allTopics.data.length
      ? allTopics.data.map((t) => ({
          topicId: t.id,
          topicName: t.name,
          categoryId: t.categoryId,
          categoryName: t.categoryName,
        }))
      : myTopics.data;
    return source
      .filter((t) => !activeCats.size || activeCats.has(t.categoryId) || mine.has(t.topicId))
      .map((t) => ({ ...t, mine: mine.has(t.topicId) }))
      .sort(
        (a, b) =>
          Number(b.mine) - Number(a.mine) ||
          a.categoryName.localeCompare(b.categoryName) ||
          a.topicName.localeCompare(b.topicName),
      );
  }, [allTopics.data, myTopics.data, categories.data]);

  const chosenTopics = useMemo(
    () => topicPool.filter((t) => chosen.has(t.topicId)),
    [topicPool, chosen],
  );

  /** Files already on the ticket being edited — shown so they are not re-uploaded. */
  const existingAttachments = useMemo(
    () => (editing ? seekAttachments.index.get(editing.id) || [] : []),
    [editing, seekAttachments.index],
  );

  /**
   * OT_SEEKER_CATEGORY_ID is a single required value, so it is prefilled from
   * whatever the seeker has already told us — the categories behind the topics
   * they ticked, else the area of interest they signed up for — and stays
   * editable. Once they pick one by hand, stop overriding it.
   */
  /**
   * The distinct categories behind the currently ticked topics.
   *
   * A seeker's saved topics routinely span several categories, but the header
   * holds exactly one OT_SEEKER_CATEGORY_ID — so ticking topics from three
   * categories still files the request under one, and only offerers serving
   * that one will ever see it. Surfaced rather than hidden.
   */
  const spannedCategories = useMemo(() => {
    const byId = new Map();
    for (const t of chosenTopics) {
      if (!byId.has(t.categoryId)) {
        byId.set(t.categoryId, { id: t.categoryId, name: t.categoryName });
      }
    }
    return [...byId.values()];
  }, [chosenTopics]);

  /**
   * Categories suggested from what the seeker has already told us — every
   * category behind a ticked topic, else the areas they signed up for.
   */
  const suggestedCategoryIds = useMemo(() => {
    const activeIds = new Set(categories.data.filter((c) => c.active).map((c) => c.id));
    const fromTopics = spannedCategories
      .map((c) => c.id)
      .filter((id) => id > 0 && activeIds.has(id));
    if (fromTopics.length) return fromTopics;
    const fromAreas = [...new Set(myAreas.data.map((a) => a.categoryId))].filter(
      (id) => id > 0 && activeIds.has(id),
    );
    return fromAreas.slice(0, 1);
  }, [spannedCategories, myAreas.data, categories.data]);

  // Derived rather than synced through an effect, so the suggestion can change
  // as topics load without a second render pass overwriting a hand-picked value.
  // By-topics requests take their category from the services picked — there
  // is nothing to choose (client, 2026-10-30). Editing keeps the ticket's own.
  const categoryIds =
    audience === AUDIENCE.TOPICS && !editing
      ? suggestedCategoryIds
      : categoryTouched
        ? pickedCategoryIds
        : suggestedCategoryIds;

  /**
   * The header holds one OT_SEEKER_CATEGORY_ID, and that single value decides
   * which offerers ever see the request. So selecting several categories is not
   * cosmetic — submit raises one ticket per category, which is the only way a
   * request reaches offerers in more than one of them.
   *
   * Editing is the exception: an existing ticket has exactly one category, so
   * picking another moves it rather than fanning out.
   */
  /**
   * Only active categories can be picked. An inactive one still appears if it
   * is already on the ticket being edited, shown read-only rather than dropped,
   * so an edit never silently reassigns a request to a different category.
   */
  const selectableCategories = useMemo(
    () => categories.data.filter((c) => c.active || categoryIds.includes(c.id)),
    [categories.data, categoryIds],
  );

  const toggleCategory = useCallback(
    (id) => {
      // Decided here rather than inside a state updater: an updater runs during
      // the next render, so a flag set in one is still unread when this function
      // returns — which silently skipped the topic sync.
      const wasOn = categoryIds.includes(id);
      let nextCategories;
      if (editing) nextCategories = [id];
      else if (wasOn) nextCategories = categoryIds.filter((x) => x !== id);
      else nextCategories = [...categoryIds, id];

      // Never leave it empty — the SP requires a category.
      if (!nextCategories.length) return;

      const turnedOn = nextCategories.includes(id);
      setCategoryTouched(true);
      setPickedCategoryIds(nextCategories);

      // Unticking a category drops its services. Ticking one adds none — the
      // seeker picks services themselves (client, 2026-10-30).
      setSelectedTopicIds((prev) => {
        const next = new Set(prev ?? []);
        for (const t of topicPool) {
          // Editing collapses to one category, so services outside it go too.
          if (editing && t.categoryId !== id) next.delete(t.topicId);
          if (t.categoryId === id && !turnedOn) next.delete(t.topicId);
        }
        return next;
      });
    },
    [categoryIds, editing, topicPool],
  );

  const openPicker = () => {
    setDraftTopicIds(new Set(chosen));
    setPickerOpen(true);
  };

  const applyPicker = () => {
    setSelectedTopicIds(new Set(draftTopicIds));
    // Let the categories follow the services just picked.
    if (!editing) setCategoryTouched(false);
    setPickerOpen(false);
  };

  const toggleTopic = (id) =>
    setSelectedTopicIds((prev) => {
      const next = new Set(prev ?? []);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const addFiles = (list) => {
    const incoming = Array.from(list || []);
    if (!incoming.length) return;
    setFiles((prev) => [...prev, ...incoming]);
  };

  /**
   * Every missing field in one list, so a single toast names them all rather
   * than making the seeker submit repeatedly to discover them one at a time.
   */
  const missing = useMemo(() => {
    const m = [];
    if (!issue.trim()) m.push("Description of the challenge you are facing");
    if (!categoryIds.length) m.push("Category");
    if (audience === AUDIENCE.OFFERER && !targetOfferer) m.push("Offerer");
    if (audience === AUDIENCE.TOPICS && chosen.size === 0) m.push("At least one service");
    if (OFF_PLATFORM_CONTACT) {
      if (!byEmail && !byWhatsapp && !byCall) m.push("At least one way to contact you");
      if ((byWhatsapp || byCall) && !phone.trim()) m.push("Phone / WhatsApp number");
    }
    return m;
  }, [
    issue,
    categoryIds,
    audience,
    targetOfferer,
    chosen.size,
    byEmail,
    byWhatsapp,
    byCall,
    phone,
  ]);

  /**
   * Load an existing ticket back into the form.
   *
   * The header fields come straight off view 1818. Topics come from the detail
   * line as *names*, so they are matched back to the seeker's topic ids — a
   * topic they have since removed from their interests simply will not re-tick,
   * which is correct: it is no longer theirs to send.
   */
  const startEdit = useCallback(
    (seek) => {
      const detail = parseProblems(seekDetails.index.get(seek.id));

      // Urgency is no longer asked for (client, 2026-09-24), but an older ticket
      // may carry one — hand it back unchanged so an edit does not blank it.
      setEditing({
        id: seek.id,
        raisedOn: seek.raisedOn,
        raisedAt: seek.raisedAt,
        urgency: seek.urgency,
      });
      setIssue(seek.narration || "");
      setByEmail(seek.byEmail);
      setByWhatsapp(seek.byWhatsapp);
      setByCall(Boolean(seek.callOn) && !seek.byWhatsapp);
      setPhone(seek.callOn || "");
      setPreferredWeekDay(seek.preferredWeekDay || "");
      setPreferredTime(toTimeInput(seek.preferredTime));
      setCategoryTouched(true);
      setPickedCategoryIds([seek.categoryId]);
      // Files already attached stay attached — there is no working delete SP —
      // so start with an empty picker; anything added here is appended.
      setFiles([]);

      const names = detail.topics
        ? detail.topics.split(",").map((t) => t.trim().toLowerCase())
        : [];
      setSelectedTopicIds(
        new Set(
          topicPool.filter((t) => names.includes(t.topicName.toLowerCase())).map((t) => t.topicId),
        ),
      );

      if (detail.to) setAudience(AUDIENCE.OFFERER);
      else if (names.length) setAudience(AUDIENCE.TOPICS);
      else setAudience(AUDIENCE.CATEGORY);

      setViewingId(null);
      setTab("raise");
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    [seekDetails.index, topicPool],
  );

  /**
   * Try to remove an attachment, and report what actually happened.
   *
   * The SP's status code can't be trusted — 1829 answers 201 and removes
   * nothing — so `deleteSeekAttachment` re-reads the row and tells us whether
   * it really went. Until the backend fixes 1828/1829 this lands on the
   * "not available yet" branch, and starts working on its own once they do.
   */
  const removeAttachment = useCallback(
    async (attachment) => {
      if (!editing) return;
      if (!window.confirm("Remove this attachment from the ticket?")) return;

      setRemovingUrl(attachment.url);
      try {
        const res = await deleteSeekAttachment({
          seekId: editing.id,
          url: attachment.url,
          isImage: attachment.kind === "image",
        });

        if (res.removed) {
          toast.success("Attachment removed");
          seekAttachments.reload();
        } else {
          toast.warning("Removing attachments isn't available yet", {
            description: `The file is still on ticket #${editing.id}. SP ${res.spname} ${
              res.called
                ? "reported success but deleted nothing"
                : "rejected the call"
            } — this will start working as soon as the backend fixes it.`,
          });
        }
      } catch (err) {
        toast.error("Could not remove the attachment", { description: err.message });
      } finally {
        setRemovingUrl(null);
      }
    },
    [editing, seekAttachments],
  );

  const cancelEdit = useCallback(() => {
    setEditing(null);
    setAudience(AUDIENCE.OFFERER);
    setIssue("");
    setFiles([]);
    setCategoryTouched(false);
    setByEmail(true);
    setByWhatsapp(false);
    setByCall(false);
    setPhone("");
    setPreferredWeekDay("");
    setPreferredTime("");
  }, []);


  // Newest rating per (request, offerer) — shown on the card and used to
  // prefill an edit.
  const ratingByKey = useMemo(() => {
    const map = new Map();
    for (const r of myRatings.data) {
      const key = `${r.seekId}:${r.offererId}`;
      const cur = map.get(key);
      if (!cur || (r.ratedAt?.getTime() || 0) > (cur.ratedAt?.getTime() || 0)) map.set(key, r);
    }
    return map;
  }, [myRatings.data]);

  const [answering, setAnswering] = useState(null);
  // Request whose offers popup is open.
  const [offersFor, setOffersFor] = useState(null);
  const reloadResponses = responses.reload;
  const answer = useCallback(
    async (response, decision, offererName) => {
      const yes = decision === RESPONSE_DECISION.ACCEPT;
      if (
        !window.confirm(
          yes
            ? `Accept ${offererName}'s offer to help?`
            : `Decline ${offererName}'s offer?`,
        )
      ) {
        return;
      }
      setAnswering(`${response.seekId}:${response.offererId}`);
      try {
        await answerOffer({ response, decision });
        toast.success(yes ? "Offer accepted" : "Offer declined", {
          description: yes
            ? `${offererName} can see you accepted.`
            : `${offererName} can see you declined.`,
        });
        reloadResponses();
      } catch (err) {
        toast.error("Could not save your answer", { description: err.message });
      } finally {
        setAnswering(null);
      }
    },
    [reloadResponses],
  );

  const reloadSeeks = seeks.reload;
  const reloadDetails = seekDetails.reload;
  const reloadAttachments = seekAttachments.reload;

  const submit = useCallback(async () => {
    if (missing.length) {
      toast.error(`Missing ${missing.length} required field${missing.length > 1 ? "s" : ""}`, {
        description: missing.join(", "),
      });
      return;
    }

    // SP 1821 does no foreign-key check — a bad seeker id saves happily — so
    // confirm the resolved registration number before writing.
    if (!hasId(regNo)) {
      toast.error("Could not identify your member record", {
        description: "Sign in again so your registration number can be resolved.",
      });
      return;
    }

    const topicNames = chosenTopics.map((t) => t.topicName);

    const confirmLines = [
      editing ? `Update enquiry #${editing.id}?` : "Submit this enquiry?",
      "",
      `Categor${categoryIds.length > 1 ? "ies" : "y"}: ${categoryIds
        .map((id) => categories.data.find((c) => c.id === id)?.name || id)
        .join(", ")}`,
      !editing && categoryIds.length > 1
        ? `This raises ${categoryIds.length} tickets — one per category.`
        : null,
      OFF_PLATFORM_CONTACT
        ? `Contact: ${[byEmail && "email", byWhatsapp && "WhatsApp", byCall && "call"]
            .filter(Boolean)
            .join(", ")}${phone.trim() ? ` (${phone.trim()})` : ""}`
        : "Contact: on the platform only",
      preferredWeekDay || preferredTime
        ? `Preferred: ${[preferredWeekDay, preferredTime].filter(Boolean).join(" ")}`
        : null,
      topicNames.length && audience === AUDIENCE.TOPICS
        ? `Topics: ${topicNames.join(", ")}`
        : null,
      files.length
        ? `Attachments: ${files.length} file${files.length > 1 ? "s" : ""} will be uploaded` +
          (editing ? " and added to the ones already there" : "")
        : null,
    ].filter((l) => l !== null);

    if (!window.confirm(confirmLines.join("\n"))) return;

    setSaving(true);
    try {
      // Upload first: a file that fails should stop the ticket, not leave a
      // saved ticket that silently claims fewer attachments than were chosen.
      let uploaded = [];
      if (files.length) {
        setUploading(true);
        try {
          uploaded = await Promise.all(
            files.map(async (f) => ({ url: await uploadFile(f), isImage: isImageFile(f) })),
          );
        } finally {
          setUploading(false);
        }
      }

      // Each ticket carries only the topics of its own category: offerers are
      // matched on these, so a Mental Health ticket listing Career topics would
      // reach the wrong people. A seek sent to one offerer stores their id.
      const problemsFor = (cid) =>
        composeSeekDetail({
          topicNames:
            audience === AUDIENCE.TOPICS
              ? chosenTopics
                  .filter((t) => t.categoryId === cid)
                  .map((t) => t.topicName)
              : [],
          offererName: audience === AUDIENCE.OFFERER ? targetOfferer?.name : "",
          offererId: audience === AUDIENCE.OFFERER ? targetOfferer?.id : null,
        });
      // One header per category. The header carries a single
      // OT_SEEKER_CATEGORY_ID and that value is what the offerer inbox filters
      // on, so a request that should reach two categories needs two rows.
      // Editing stays a single row — a ticket already has its category.
      const targets = editing ? [categoryIds[0]] : categoryIds;
      const warnings = [];
      const ids = [];

      for (const cid of targets) {
        // A real id switches SP 1821 to NEWEXISTING "EXISTING"; the original
        // raised date/time are passed back so an edit does not re-stamp them.
        const res = await saveSeek({
          id: editing?.id || 0,
          seekerId: regNo,
          categoryId: cid,
          narration: issue.trim(),
          urgency: editing?.urgency || "",
          // Off-platform contact is switched off: always saved as no.
          byEmail: OFF_PLATFORM_CONTACT && byEmail,
          byWhatsapp: OFF_PLATFORM_CONTACT && byWhatsapp,
          callOn: OFF_PLATFORM_CONTACT && (byWhatsapp || byCall) ? phone.trim() : "",
          preferredTime: timeToDateTime(preferredTime),
          preferredWeekDay,
          ...(editing ? { raisedOn: editing.raisedOn, raisedAt: editing.raisedAt } : {}),
        });
        ids.push(res.id);

        // Both of these are keyed on the header id, so they can only run once
        // it has landed. Neither failure should lose the ticket already saved.
        const problems = problemsFor(cid);
        if (problems) {
          try {
            await saveSeekDetail({ seekId: res.id, problems });
          } catch (err) {
            warnings.push(`#${res.id}'s topic detail did not save (${err.message})`);
          }
        }

        let attached = 0;
        for (const a of uploaded) {
          try {
            await saveSeekAttachment({ seekId: res.id, url: a.url, isImage: a.isImage });
            attached += 1;
          } catch {
            // Named below rather than thrown: the file is uploaded and the
            // ticket exists, only the link between them is missing.
          }
        }
        if (attached < uploaded.length) {
          warnings.push(
            `${uploaded.length - attached} of ${uploaded.length} attachments did not link to #${res.id}`,
          );
        }
      }

      const label = ids.map((n) => `#${n}`).join(", ");
      toast.success(
        editing
          ? `Enquiry ${label} updated`
          : ids.length > 1
            ? `${ids.length} tickets raised — ${label}`
            : `Enquiry submitted — ticket ${label}`,
        {
          description: warnings.length
            ? `Saved, but ${warnings.join("; ")}.`
            : editing
              ? "Your changes are live."
              : ids.length > 1
                ? "One per category, so offerers in each will see it."
                : "An offerer will pick this up.",
        },
      );

      setIssue("");
      setFiles([]);
      setEditing(null);
      setCategoryTouched(false);
      reloadSeeks();
      reloadDetails();
      reloadAttachments();
      // Jump to the list so the seeker sees the ticket they just raised or edited.
      setTab("list");
    } catch (err) {
      toast.error("Could not submit your enquiry", {
        description: err.message || "Please try again.",
      });
    } finally {
      setSaving(false);
    }
  }, [
    missing,
    regNo,
    audience,
    files,
    categories.data,
    categoryIds,
    byEmail,
    byWhatsapp,
    byCall,
    phone,
    preferredWeekDay,
    preferredTime,
    issue,
    chosenTopics,
    targetOfferer,
    editing,
    reloadSeeks,
    reloadDetails,
    reloadAttachments,
  ]);

  if (!hasId(regNo)) {
    return (
      <PageContainer>
        <div className="flex items-start gap-2 rounded-lg border p-3">
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <p className="text-xs text-muted-foreground">
            Seeking assistance needs a member record. Sign in as a Seeker to raise an
            enquiry.
          </p>
        </div>
      </PageContainer>
    );
  }

  const contactToggles = [
    { key: "email", label: "Email", icon: Mail, on: byEmail, set: setByEmail },
    { key: "whatsapp", label: "WhatsApp", icon: MessageCircle, on: byWhatsapp, set: setByWhatsapp },
    { key: "call", label: "Call", icon: Phone, on: byCall, set: setByCall },
  ];

  return (
    <PageContainer>
      <div className="mb-3">
        <h1 className="text-lg font-bold tracking-tight md:text-xl">Seek assistance</h1>
        <p className="text-xs text-muted-foreground">
          Describe your challenges and reach out to an offerer for guidance
        </p>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="raise">
            <Send className="size-3.5" /> Raise a request
          </TabsTrigger>
          <TabsTrigger value="list">
            <Ticket className="size-3.5" /> My enquiries
            {seeks.meta.totalRecords > 0 && ` (${seeks.meta.totalRecords})`}
            {newReplySeekIds.size > 0 && (
              <span
                className="ml-1 rounded-full bg-primary px-1.5 text-[10px] font-semibold leading-4 text-primary-foreground"
                aria-label={`${newReplySeekIds.size} with a new reply`}
              >
                {newReplySeekIds.size}
              </span>
            )}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="raise">
          <div className="space-y-3">
            {editing && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
                <Pencil className="size-4 shrink-0 text-primary" />
                <p className="text-[11px] text-primary">
                  Editing enquiry <span className="font-mono font-semibold">#{editing.id}</span> —
                  saving updates it instead of raising a new one.
                </p>
                <Button
                  size="sm"
                  variant="ghost"
                  className="ml-auto h-7 text-[11px]"
                  onClick={cancelEdit}
                >
                  Cancel edit
                </Button>
              </div>
            )}
        {/* Who it goes to */}
        <section className="rounded-lg border bg-card p-3">
          {/* One offerer only (client, 2026-11-07): "Everyone in a category" and
              "By my topics" showed the request to every offerer with that
              category/topic, weak matches included — that breaks the one-to-one
              idea. New requests always go to one offerer. An older request that
              was shared wider keeps its mode on edit, with a way to narrow it. */}
          <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
            <UserIcon className="size-3.5 text-primary" /> Send this to one offerer
          </p>
          {audience !== AUDIENCE.OFFERER && (
            <div className="mb-3 rounded-lg border border-dashed p-2.5 text-[11px] text-muted-foreground">
              This earlier request was shared with every offerer
              {audience === AUDIENCE.CATEGORY ? " in its category" : " of its topics"}.
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2 h-11 w-full text-xs md:h-8"
                onClick={() => setAudience(AUDIENCE.OFFERER)}
              >
                Send it to one offerer instead
              </Button>
            </div>
          )}

          {audience === AUDIENCE.OFFERER && (
            <div className="space-y-1">
              <Label className="text-[10px] uppercase tracking-wide text-muted-foreground/70">
                Offerer
              </Label>
              <Select
                value={targetOfferer ? String(targetOfferer.id) : ""}
                onValueChange={(v) =>
                  setTargetOfferer(
                    offererChoices.find((c) => c.offerer.id === Number(v))?.offerer || null,
                  )
                }
                disabled={offererChoices.length === 0}
              >
                <SelectTrigger className="h-11 w-full text-base md:h-9 md:text-sm">
                  <SelectValue
                    placeholder={
                      matches.loading
                        ? "Finding your matches…"
                        : offererChoices.length
                          ? "Choose a matched offerer…"
                          : "No matched offerers yet"
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {offererChoices.map(({ offerer: o, score }) => (
                    <SelectItem key={o.id} value={String(o.id)}>
                      {o.name || "(no name)"} · {o.city || o.country || "—"}
                      {score != null && ` · ${score}% match`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                {!matches.loading && offererChoices.length === 0 ? (
                  <>
                    No offerer covers the areas and topics on your{" "}
                    <Link to="/profile" className="text-primary hover:underline">
                      profile
                    </Link>{" "}
                    yet. Add what you need help with there, or{" "}
                  </>
                ) : (
                  <>Only offerers matched to your areas and topics are listed. You can also </>
                )}
                <Link to="/offerers" className="text-primary hover:underline">
                  browse offerers
                </Link>
                {!matches.loading && offererChoices.length === 0 ? "." : " to pick one."}
              </p>
            </div>
          )}

          {audience === AUDIENCE.TOPICS && (
            <div className="border-t pt-3">
              <p className="text-sm font-semibold">Services you need</p>
              <p className="mb-2 text-[11px] text-muted-foreground">
                Pick only what this request is about. Offerers of these services will see
                it.
              </p>

              {chosenTopics.length > 0 && (
                <ul className="mb-2 flex flex-wrap gap-1.5">
                  {chosenTopics.map((t) => (
                    <li
                      key={t.topicId}
                      className="flex items-center gap-1 rounded-full bg-primary/10 py-0.5 pl-3 pr-0.5 text-xs font-medium text-primary"
                    >
                      <span className="max-w-[14rem] truncate" title={`${t.topicName} · ${t.categoryName}`}>
                        {t.topicName}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleTopic(t.topicId)}
                        aria-label={`Remove ${t.topicName}`}
                        className="flex size-8 items-center justify-center rounded-full hover:bg-primary/15 cursor-pointer"
                      >
                        <X className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <Button
                type="button"
                size="lg"
                variant={chosenTopics.length ? "outline" : "default"}
                className="h-12 w-full text-sm"
                disabled={allTopics.loading && myTopics.loading}
                onClick={openPicker}
              >
                <Plus className="size-4" />
                {chosenTopics.length ? "Add or change services" : "Request a service"}
              </Button>
            </div>
          )}

          {/* OT_SEEKER_CATEGORY_ID — required on the header, whatever the audience.
              By topics: derived from the services, shown as one line only. */}
          {audience === AUDIENCE.TOPICS && !editing ? (
            chosenTopics.length > 0 && (
              <p className="mt-2 text-[11px] text-muted-foreground">
                Filed under:{" "}
                <span className="font-medium text-foreground">
                  {categoryIds
                    .map((id) => categories.data.find((c) => c.id === id)?.name)
                    .filter(Boolean)
                    .join(", ")}
                </span>
                {categoryIds.length > 1 &&
                  ` (${categoryIds.length} requests are raised, one per category)`}
              </p>
            )
          ) : (
          <div className="mt-3 space-y-1 border-t pt-3">
            <p className="text-sm font-semibold">Category</p>
            <p className="pb-1 text-[11px] text-muted-foreground">
              Pick the category this request belongs to.
            </p>
            {/* Compact pills (client, 2026-10-30). An inactive category already on
                the ticket still shows, read-only, so an edit doesn't hide it. */}
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Category">
              {selectableCategories.map((c) => {
                const on = categoryIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={on}
                    disabled={!c.active}
                    title={c.active ? undefined : `${c.name} is no longer an active category`}
                    onClick={() => toggleCategory(c.id)}
                    className={cn(
                      "inline-flex min-h-11 items-center gap-1 rounded-full border px-3 text-xs font-medium transition-colors md:min-h-8",
                      on
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background text-foreground hover:border-primary/50",
                      !c.active && "cursor-not-allowed opacity-50",
                      c.active && "cursor-pointer",
                    )}
                  >
                    {on && <Check className="size-3.5" />}
                    {c.name}
                  </button>
                );
              })}
            </div>
            {!editing && categoryIds.length > 1 && (
              <p className="text-[10px] text-muted-foreground">
                {categoryIds.length} categories picked, so {categoryIds.length} requests are
                raised, one per category.
              </p>
            )}
          </div>
          )}
        </section>

        {/* The issue */}
        <section className="space-y-1 rounded-lg border bg-card p-3">
          <Label htmlFor="issue" className="text-sm font-semibold">
            Describe the challenge you are facing
          </Label>
          <Textarea
            id="issue"
            rows={6}
            className="min-h-28"
            value={issue}
            onChange={(e) => setIssue(e.target.value)}
            placeholder="What are you stuck on? What have you already tried?"
          />
        </section>

        {/* Attachments */}
        <section className="rounded-lg border bg-card p-3">
          <p className="mb-1.5 text-sm font-semibold">Attachments</p>

          {/* What is already on this ticket, when editing one. Shown by default
              so nobody re-uploads a file that is already there. */}
          {editing && existingAttachments.length > 0 && (
            <div className="mb-2 rounded-lg border bg-muted/30 p-2">
              <p className="mb-1.5 text-[10px] uppercase tracking-wide text-muted-foreground/70">
                Already attached ({existingAttachments.length})
              </p>
              <ul className="space-y-1">
                {existingAttachments.map((a, i) => (
                  <li
                    key={a.url}
                    className="flex items-center gap-2 rounded-md border bg-background px-2 py-1.5 text-[11px]"
                  >
                    <Paperclip className="size-3 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{fileLabel(a.url, i)}</span>
                    <a
                      href={a.url}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 text-primary hover:underline"
                    >
                      Open
                    </a>
                    <button
                      type="button"
                      onClick={() => removeAttachment(a)}
                      disabled={removingUrl === a.url}
                      title="Remove this attachment"
                      aria-label={`Remove attachment ${i + 1}`}
                      className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive disabled:opacity-40"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-[10px] text-muted-foreground">
                Anything you add below is added to these.
              </p>
            </div>
          )}

          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-4 text-[11px] text-muted-foreground hover:border-primary/50 hover:text-foreground">
            <Paperclip className="size-3.5" />
            {editing && existingAttachments.length > 0
              ? "Add more files or images"
              : "Add files or images"}
            <input
              type="file"
              multiple
              accept="*/*"
              className="hidden"
              onChange={(e) => {
                addFiles(e.target.files);
                e.target.value = "";
              }}
            />
          </label>

          {files.length > 0 && (
            <ul className="mt-2 space-y-1">
              {files.map((f, i) => (
                <li
                  key={`${f.name}-${i}`}
                  className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-[11px]"
                >
                  <Paperclip className="size-3 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {(f.size / 1024).toFixed(0)} KB
                  </span>
                  <button
                    type="button"
                    onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))}
                    aria-label={`Remove ${f.name}`}
                    className="flex size-5 shrink-0 items-center justify-center rounded-full hover:bg-destructive/15 hover:text-destructive cursor-pointer"
                  >
                    <X className="size-3" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Contact */}
        <section className="grid gap-3 rounded-lg border bg-card p-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label className="text-[10px] uppercase tracking-wide text-muted-foreground/70">
              Preferred day
            </Label>
            <Select value={preferredWeekDay} onValueChange={setPreferredWeekDay}>
              <SelectTrigger>
                <SelectValue placeholder="Any day" />
              </SelectTrigger>
              <SelectContent>
                {WEEK_DAYS.map((d) => (
                  <SelectItem key={d} value={d}>
                    {d}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {!OFF_PLATFORM_CONTACT && (
            <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground sm:col-span-2">
              <MessageCircle className="mt-0.5 size-3.5 shrink-0 text-primary" />
              All communication stays on the platform — the offerer replies to you here.
            </p>
          )}

          {OFF_PLATFORM_CONTACT && (
          <div className="space-y-1.5 sm:col-span-2">
            <Label className="text-[10px] uppercase tracking-wide text-muted-foreground/70">
              How should we contact you?
            </Label>
            <div className="flex flex-wrap gap-1.5">
              {contactToggles.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => c.set(!c.on)}
                  aria-pressed={c.on}
                  className={cn(
                    "flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-medium transition-colors cursor-pointer",
                    c.on
                      ? "bg-primary/15 text-primary"
                      : "border text-muted-foreground hover:text-foreground",
                  )}
                >
                  <c.icon className="size-3.5" />
                  {c.label}
                </button>
              ))}
            </div>
          </div>
          )}

          {OFF_PLATFORM_CONTACT && (byWhatsapp || byCall) && (
            <div className="space-y-1">
              <Label htmlFor="contact-value">Phone / WhatsApp number</Label>
              <Input
                id="contact-value"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+254 7xx xxx xxx"
              />
            </div>
          )}

          <div className="space-y-1">
            <Label htmlFor="preferred-time">Preferred time</Label>
            <Input
              id="preferred-time"
              type="time"
              value={preferredTime}
              onChange={(e) => setPreferredTime(e.target.value)}
            />
          </div>

          {OFF_PLATFORM_CONTACT && byEmail && (
            <p className="text-[10px] text-muted-foreground sm:col-span-2">
              Email goes to your account address, {user?.email || "—"}.
            </p>
          )}
        </section>

        <Button className="h-10 w-full" onClick={submit} disabled={saving}>
          <Send className="size-4" />
          {uploading
            ? "Uploading files…"
            : saving
              ? "Saving…"
              : editing
                ? `Update enquiry #${editing.id}`
                : "Submit your issue"}
        </Button>
          </div>
        </TabsContent>

        <TabsContent value="list">
        {/* The seeker's own seeks — view 1818 filtered on OT_SEEKER_ID. */}
        <section className="rounded-lg border bg-card p-3">
          <div className="mb-2 flex items-center gap-1.5">
            <Ticket className="size-4 text-muted-foreground" />
            <p className="text-sm font-semibold">Your enquiries</p>
            {seeks.meta.totalRecords > 0 && (
              <span className="text-[11px] text-muted-foreground">
                ({seeks.meta.totalRecords})
              </span>
            )}
          </div>

          {seeks.loading ? (
            <div className="space-y-1.5">
              <div className="shimmer h-12 rounded-md" />
              <div className="shimmer h-12 rounded-md" />
            </div>
          ) : seeks.error ? (
            <p className="text-[11px] text-destructive">{seeks.error}</p>
          ) : seeks.data.length === 0 ? (
            <p className="text-[11px] text-muted-foreground">
              You haven't raised an enquiry yet. Your submitted tickets will appear here.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {seeks.data.map((s) => (
                <li
                  key={s.id}
                  className={cn(
                    "rounded-lg border bg-card p-3",
                    newReplySeekIds.has(s.id) && "border-primary/60 ring-1 ring-primary/30",
                  )}
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-xs font-semibold">#{s.id}</span>
                    <span className="text-[11px] text-muted-foreground">
                      {formatWhen(s.raisedOn, s.raisedAt)}
                    </span>
                    {newReplySeekIds.has(s.id) && (
                      <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-primary-foreground">
                        New reply
                      </span>
                    )}
                    <span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                      {s.closed || "Open"}
                    </span>
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-sm">{s.narration || "(no description)"}</p>
                  {(() => {
                    const d = parseProblems(seekDetails.index.get(s.id));
                    const atts = seekAttachments.index.get(s.id) || [];
                    if (!d.topics && !d.to && !d.raw && !atts.length) return null;
                    return (
                      <>
                        {(d.topics || d.to || d.raw) && (
                          <p className="mt-1 text-[11px] text-muted-foreground">
                            {d.topics && <>Topics: {d.topics}</>}
                            {d.topics && d.to && " · "}
                            {d.to && <>Sent to: {d.to}</>}
                            {d.raw}
                          </p>
                        )}
                        {atts.length > 0 && (
                          <p className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
                            <Paperclip className="size-3" /> {atts.length} attachment
                            {atts.length > 1 ? "s" : ""}
                          </p>
                        )}
                      </>
                    );
                  })()}

                  {/* Actions — labelled buttons, and offers in their own popup. */}
                  {(() => {
                    const offers = latestPerOfferer(responses.index.get(s.id));
                    const accepted = offers.filter((r) => r.decision === RESPONSE_DECISION.ACCEPT);
                    const pending = offers.filter((r) => !r.decision);
                    const nameOf = (id) =>
                      offerers.data.find((o) => o.id === id)?.name || "an offerer";
                    return (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-11 md:h-8"
                          onClick={() => setViewingId(s.id)}
                        >
                          <Eye className="size-3.5" /> View
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-11 md:h-8"
                          onClick={() => startEdit(s)}
                        >
                          <Pencil className="size-3.5" /> Edit
                        </Button>
                        {accepted.length > 0 ? (
                          <>
                            <Button
                              size="sm"
                              className="h-11 bg-emerald-600 text-white hover:bg-emerald-700 md:h-8"
                              onClick={() => setOffersFor(s.id)}
                            >
                              <CheckCircle2 className="size-3.5" /> Accepted:{" "}
                              {accepted.map((r) => nameOf(r.offererId)).join(", ")}
                            </Button>
                            {accepted.map((r) => {
                              const given = ratingByKey.get(`${s.id}:${r.offererId}`);
                              const offerer = { id: r.offererId, name: nameOf(r.offererId) };
                              return (
                                <Button
                                  key={r.offererId}
                                  size="sm"
                                  variant="outline"
                                  className="h-11 border-amber-400/60 md:h-8"
                                  onClick={() => setRating({ seekId: s.id, offerer, existing: given })}
                                >
                                  <Star
                                    className={cn(
                                      "size-3.5",
                                      given && "fill-amber-400 text-amber-400",
                                    )}
                                  />
                                  {given
                                    ? `${given.stars ?? "–"}/5 · Edit rating`
                                    : accepted.length > 1
                                      ? `Rate ${offerer.name}`
                                      : "Rate the work"}
                                </Button>
                              );
                            })}
                          </>
                        ) : pending.length > 0 ? (
                          <Button
                            size="sm"
                            className="h-11 md:h-8"
                            onClick={() => setOffersFor(s.id)}
                          >
                            <Inbox className="size-3.5" /> Read {pending.length} new repl
                            {pending.length > 1 ? "ies" : "y"}
                          </Button>
                        ) : offers.length > 0 ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-11 md:h-8"
                            onClick={() => setOffersFor(s.id)}
                          >
                            <Inbox className="size-3.5" /> Offers ({offers.length})
                          </Button>
                        ) : (
                          <span className="flex items-center px-1 text-[11px] text-muted-foreground">
                            No offers yet
                          </span>
                        )}
                      </div>
                    );
                  })()}
                </li>
              ))}
            </ul>
          )}
        </section>
        </TabsContent>
      </Tabs>

      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Request a service</DialogTitle>
            <DialogDescription>
              Tick what you need help with. Your saved topics are listed first.
            </DialogDescription>
          </DialogHeader>
          {allTopics.loading && myTopics.loading ? (
            <div className="space-y-2">
              <div className="shimmer h-10 rounded-lg" />
              <div className="shimmer h-10 rounded-lg" />
            </div>
          ) : (
            <CheckList
              options={topicPool.map((t) => ({
                value: t.topicId,
                label: t.topicName,
                hint: t.mine ? `${t.categoryName} · your topic` : t.categoryName,
              }))}
              selected={draftTopicIds}
              onToggle={(id) =>
                setDraftTopicIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                })
              }
              searchable
              searchPlaceholder="Search services…"
              emptyText="No services have been set up yet."
              listClassName="max-h-[50vh]"
            />
          )}
          <DialogFooter className="gap-2">
            <Button variant="ghost" className="h-11 md:h-9" onClick={() => setPickerOpen(false)}>
              Cancel
            </Button>
            <Button className="h-11 md:h-9" onClick={applyPicker}>
              Done{draftTopicIds.size ? ` (${draftTopicIds.size})` : ""}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={offersFor !== null} onOpenChange={(open) => !open && setOffersFor(null)}>
        <DialogContent className="max-h-[85vh] w-[calc(100%-2rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Offers on #{offersFor}</DialogTitle>
            <DialogDescription>Accept the offerer you want to work with.</DialogDescription>
          </DialogHeader>
          {(() => {
            const seek = seeks.data.find((x) => x.id === offersFor);
            if (!seek) return null;
            const offers = latestPerOfferer(responses.index.get(seek.id));
            return (
              <ul className="space-y-2">
                {offers.map((r) => {
                  const name =
                    offerers.data.find((o) => o.id === r.offererId)?.name || "An offerer";
                  const busy = answering === `${r.seekId}:${r.offererId}`;
                  const accepted = r.decision === RESPONSE_DECISION.ACCEPT;
                  const declined = r.decision === RESPONSE_DECISION.REJECT;
                  const given = ratingByKey.get(`${seek.id}:${r.offererId}`);
                  return (
                    <li
                      key={r.offererId}
                      className={cn(
                        "rounded-lg border p-3",
                        accepted && "border-emerald-500/40 bg-emerald-500/5",
                      )}
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Link
                          to={`/member/${r.offererId}`}
                          className="text-sm font-semibold hover:text-primary hover:underline"
                        >
                          {name}
                        </Link>
                        {r.respondedAt && (
                          <span className="ml-auto text-[11px] text-muted-foreground">
                            {formatWhen(r.respondedAt, r.respondedAt)}
                          </span>
                        )}
                      </div>
                      {r.narration && <p className="mt-1 text-sm">“{r.narration}”</p>}
                      <Button size="sm" variant="outline" className="mt-2 h-11 md:h-8" asChild>
                        <Link to={`/chat/${r.offererId}?about=${seek.id}`}>
                          <MessageSquare className="size-3.5" /> Message {name.split(" ")[0]}
                        </Link>
                      </Button>

                      {accepted ? (
                        <div className="mt-2 space-y-1.5">
                          <p className="flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="size-3.5" /> You accepted this offer
                          </p>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-11 md:h-8"
                            onClick={() => {
                              setOffersFor(null);
                              setRating({
                                seekId: seek.id,
                                offerer: { id: r.offererId, name },
                                existing: given,
                              });
                            }}
                          >
                            <Star
                              className={cn("size-3.5", given && "fill-amber-400 text-amber-400")}
                            />
                            {given ? `${given.stars ?? "–"}/5 · Edit rating` : `Rate ${name}`}
                          </Button>
                        </div>
                      ) : declined ? (
                        <p className="mt-2 flex items-center gap-1 text-xs text-muted-foreground">
                          <X className="size-3.5" /> You declined this offer
                        </p>
                      ) : (
                        <div className="mt-2 grid grid-cols-2 gap-1.5">
                          <Button
                            className="h-11 bg-emerald-600 text-white hover:bg-emerald-700 md:h-9"
                            disabled={busy}
                            onClick={() => answer(r, RESPONSE_DECISION.ACCEPT, name)}
                          >
                            <Check className="size-4" /> Accept
                          </Button>
                          <Button
                            variant="outline"
                            className="h-11 md:h-9"
                            disabled={busy}
                            onClick={() => answer(r, RESPONSE_DECISION.REJECT, name)}
                          >
                            <X className="size-4" /> Decline
                          </Button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            );
          })()}
        </DialogContent>
      </Dialog>

      <RateOffererDialog
        key={rating ? `${rating.seekId}:${rating.offerer.id}:${rating.existing ? "edit" : "new"}` : "closed"}
        existing={rating?.existing}
        open={rating !== null}
        onOpenChange={(open) => !open && setRating(null)}
        offerer={rating?.offerer}
        seekId={rating?.seekId}
        seekerId={regNo}
        onSaved={myRatings.reload}
      />

      <SeekViewerDialog
        seek={seeks.data.find((s) => s.id === viewingId) || null}
        detail={parseProblems(seekDetails.index.get(viewingId))}
        attachments={seekAttachments.index.get(viewingId) || []}
        categoryName={
          categories.data.find(
            (c) => c.id === seeks.data.find((s) => s.id === viewingId)?.categoryId,
          )?.name
        }
        open={viewingId !== null}
        onOpenChange={(open) => !open && setViewingId(null)}
      />
    </PageContainer>
  );
}
