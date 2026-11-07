import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { Plus, X, RefreshCw, AlertCircle, Layers, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button.jsx";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog.jsx";
import { CheckList } from "@/components/ui/check-list.jsx";
import { Label } from "@/components/ui/label.jsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.jsx";
import { ProficiencySlider } from "@/components/ui/proficiency-slider.jsx";
import { useCategories, useTopics, useUserCategories, useUserTopics } from "@/hooks/use-p2p.js";
import { useProficiency } from "@/hooks/use-proficiency.js";
import { removeLevel, setLevels } from "@/lib/proficiency-store.js";
import {
  addUserCategory,
  addUserTopic,
  removeUserCategory,
  removeUserTopic,
} from "@/api/p2p.js";
import { cn, hasId } from "@/lib/utils.js";

/**
 * A member's interests: areas with their topics nested inside.
 *
 * Backed by areas of interest (SP 1702 / view 1703) and topics of interest
 * (SP 1705 / view 1704). A topic row carries its category, so topics are
 * grouped under the area they belong to.
 *
 * Only two requests fire on load — the member's areas and the member's topics.
 * The pick-lists live in the "Add interests" dialog and fetch on open, topics
 * scoped server-side to the area being looked at.
 */
/** "Added 1 area and 3 topics". */
function summariseAdd(areas, topics) {
  const part = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const bits = [areas && part(areas, "area"), topics && part(topics, "topic")].filter(Boolean);
  return `Added ${bits.join(" and ")}`;
}

export function InterestsManager({ userId, userType, className }) {
  const myAreas = useUserCategories({ userId });
  const myTopics = useUserTopics({ userId });
  const proficiency = useProficiency(userId);

  // Only offerers rate a topic — they are the ones offering to help with it.
  // A seeker is listing what they want help with, so no slider. The type is on
  // every row of both views, so the caller need not pass it.
  const resolvedType = (
    userType ||
    myTopics.data[0]?.userType ||
    myAreas.data[0]?.userType ||
    ""
  ).toUpperCase();
  const rates = resolvedType === "OFFERER" || resolvedType === "ALL";

  // Levels being edited but not yet saved, keyed by topic id. Sliders read
  // through here so a drag shows immediately; Save writes the lot.
  const [draft, setDraft] = useState({});

  const [busy, setBusy] = useState(false);
  // null = closed; {} = open with no area chosen; an area row = open on it.
  const [adding, setAdding] = useState(null);

  const reloadAreas = myAreas.reload;
  const reloadTopics = myTopics.reload;

  const run = useCallback(async (fn, okMsg, ...reloads) => {
    setBusy(true);
    try {
      await fn();
      toast.success(okMsg);
      reloads.forEach((r) => r());
    } catch (err) {
      toast.error(err.message || "That didn't save.");
    } finally {
      setBusy(false);
    }
  }, []);

  /** Chosen topics, bucketed by the area they belong to. */
  const topicsByArea = useMemo(() => {
    const map = new Map();
    for (const t of myTopics.data) {
      if (!map.has(t.categoryId)) map.set(t.categoryId, []);
      map.get(t.categoryId).push(t);
    }
    return map;
  }, [myTopics.data]);

  const chosenAreaIds = useMemo(
    () => new Set(myAreas.data.map((a) => a.categoryId)),
    [myAreas.data],
  );
  const chosenTopicIds = useMemo(
    () => new Set(myTopics.data.map((t) => t.topicId)),
    [myTopics.data],
  );

  const loading = myAreas.loading || myTopics.loading;
  const error = myAreas.error || myTopics.error;
  const reloadAll = useCallback(() => {
    reloadAreas();
    reloadTopics();
  }, [reloadAreas, reloadTopics]);

  /** What a topic's slider shows: the unsaved value if there is one. */
  const levelFor = (topicId) => draft[topicId] ?? proficiency.levelOf(topicId);

  const unsaved = Object.entries(draft).filter(
    ([topicId, level]) => level !== proficiency.levelOf(topicId),
  );

  const saveLevels = () => {
    setLevels(userId, draft);
    setDraft({});
    toast.success(
      unsaved.length === 1
        ? "Proficiency saved"
        : `Proficiency saved for ${unsaved.length} topics`,
    );
  };

  if (!hasId(userId)) {
    return (
      <div className={cn("rounded-lg border border-dashed p-6 text-center", className)}>
        <p className="text-xs text-muted-foreground">
          Choose a member above to see and edit their interests.
        </p>
      </div>
    );
  }

  return (
    <div className={cn("space-y-3", className)}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-semibold">
            <Layers className="size-3.5 text-primary" /> Areas of interest
          </p>
          <p className="text-[11px] text-muted-foreground">
            Pick an area and its topics in one go.
            {rates && " Set how well you know each one as you add it."}
          </p>
          {rates && (
            <p className="text-[10px] text-muted-foreground/80">
              Proficiency is kept on this device — the server has no field for it yet.
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            onClick={reloadAll}
            disabled={loading}
            aria-label="Refresh"
          >
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          </Button>
          <Button size="sm" className="h-8 text-xs" onClick={() => setAdding({})}>
            <Plus className="size-3.5" /> Add interests
          </Button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div className="min-w-0 flex-1">
            <p className="text-xs break-words">{error}</p>
            <Button variant="outline" size="sm" className="mt-2 h-8 text-xs" onClick={reloadAll}>
              Try again
            </Button>
          </div>
        </div>
      )}

      {loading && !error && (
        <div className="space-y-2">
          {[0, 1].map((i) => (
            <div key={i} className="rounded-lg border bg-card p-3">
              <div className="shimmer h-4 w-1/3 rounded" />
              <div className="mt-2 flex gap-1.5">
                <div className="shimmer h-6 w-24 rounded-full" />
                <div className="shimmer h-6 w-20 rounded-full" />
              </div>
            </div>
          ))}
        </div>
      )}

      {!loading && !error && myAreas.data.length === 0 && (
        <p className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
          No areas yet. Use “Add interests” to get started.
        </p>
      )}

      {/* One card per area, with that area's topics inside it */}
      {!loading &&
        !error &&
        myAreas.data.map((area) => {
          const topics = topicsByArea.get(area.categoryId) || [];
          return (
            <div key={area.categoryId} className="rounded-lg border bg-card p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">
                    {area.categoryName || `Category #${area.categoryId}`}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {topics.length} topic{topics.length === 1 ? "" : "s"}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs"
                    disabled={busy}
                    onClick={() => setAdding(area)}
                  >
                    <Plus className="size-3.5" /> Add topics
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    aria-label={`Remove ${area.categoryName}`}
                    title="Remove this area"
                    disabled={busy}
                    onClick={() =>
                      // The two objects are stored independently, so clear this
                      // area's topics first or they'd be left orphaned.
                      run(
                        async () => {
                          for (const t of topics) {
                            await removeUserTopic(userId, t.topicId);
                          }
                          await removeUserCategory(userId, area.categoryId);
                        },
                        `Removed ${area.categoryName}`,
                        reloadAreas,
                        reloadTopics,
                      )
                    }
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>

              {topics.length > 0 ? (
                <ul className="space-y-1.5">
                  {topics.map((t) => (
                    <li key={t.topicId} className="rounded-lg border bg-background px-3 py-2">
                      <div className="flex items-start justify-between gap-2">
                        <p className="min-w-0 text-[13px] font-medium">
                          <span className="text-muted-foreground">
                            {area.categoryName || `Category #${area.categoryId}`}
                          </span>
                          <span className="px-1.5 text-primary">•</span>
                          {t.topicName || `#${t.topicId}`}
                          {rates && (
                            <span className="ml-1 text-[11px] font-normal text-muted-foreground">
                              (Offer Guidance)
                            </span>
                          )}
                        </p>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            run(
                              async () => {
                                await removeUserTopic(userId, t.topicId);
                                removeLevel(userId, t.topicId);
                                setDraft(({ [t.topicId]: _dropped, ...rest }) => rest);
                              },
                              `Removed ${t.topicName}`,
                              reloadTopics,
                            )
                          }
                          aria-label={`Remove ${t.topicName}`}
                          title="Remove"
                          className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/15 hover:text-destructive cursor-pointer"
                        >
                          <X className="size-3.5" />
                        </button>
                      </div>
                      {rates && (
                        <ProficiencySlider
                          compact
                          label="How well do you know it?"
                          className="mt-1.5 border-t pt-1.5"
                          value={levelFor(t.topicId)}
                          onChange={(v) => setDraft((d) => ({ ...d, [t.topicId]: v }))}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[11px] text-muted-foreground">
                  No topics picked in this area yet.
                </p>
              )}
            </div>
          );
        })}

      {/* One Save for every slider on the screen — a drag is a draft until it
          is pressed, so a stray touch while scrolling changes nothing. */}
      {rates && !loading && !error && myTopics.data.length > 0 && (
        <div className="sticky bottom-16 z-10 -mx-1 rounded-lg border bg-card/95 p-2 backdrop-blur md:bottom-2">
          <Button
            className="h-11 w-full"
            disabled={unsaved.length === 0}
            onClick={saveLevels}
          >
            {unsaved.length === 0
              ? "Save"
              : `Save ${unsaved.length} change${unsaved.length === 1 ? "" : "s"}`}
          </Button>
        </div>
      )}

      {adding && (
        <AddInterestsDialog
          startArea={adding.categoryId ? adding : null}
          chosenAreaIds={chosenAreaIds}
          chosenTopicIds={chosenTopicIds}
          rates={rates}
          levelOf={proficiency.levelOf}
          onClose={() => setAdding(null)}
          onSave={({ areaIds, topics }) =>
            run(
              async () => {
                // Area rows first, then the topics under them.
                await Promise.all(areaIds.map((id) => addUserCategory(userId, id)));
                await Promise.all(topics.map((t) => addUserTopic(userId, t.topicId)));
                if (rates && topics.length > 0) {
                  setLevels(
                    userId,
                    Object.fromEntries(topics.map((t) => [t.topicId, t.level])),
                  );
                }
              },
              summariseAdd(areaIds.length, topics.length),
              reloadAreas,
              reloadTopics,
            )
          }
        />
      )}
    </div>
  );
}

/**
 * One dialog for the whole "add" job (client, 2026-11-07): pick an area, tick
 * its topics, and — for offerers — set each topic's proficiency right there.
 * One Save writes the lot, instead of add area → reopen → add topic → back out
 * → drag sliders → Save.
 *
 * Switching area keeps what was ticked in the previous one, so several areas
 * can be filled in one go. Topics already on the profile show ticked and
 * locked, which also stops SP 1705 inserting a duplicate (CREATE does not
 * de-duplicate). Picking an area and no topics adds just the area — for an
 * offerer that means "the whole category".
 */
function AddInterestsDialog({
  startArea,
  chosenAreaIds,
  chosenTopicIds,
  rates,
  levelOf,
  onSave,
  onClose,
}) {
  const categories = useCategories();
  const [areaId, setAreaId] = useState(startArea?.categoryId ?? 0);
  // topicId -> { topicId, categoryId, topicName, categoryName, level }
  const [picked, setPicked] = useState(() => new Map());

  const topics = useTopics({ categoryId: areaId || undefined, enabled: areaId > 0 });

  const areaOptions = useMemo(
    () => categories.data.filter((c) => c.active || chosenAreaIds.has(c.id)),
    [categories.data, chosenAreaIds],
  );
  const area = areaOptions.find((c) => c.id === areaId);
  const areaName = area?.name || startArea?.categoryName || "";

  const options = useMemo(
    () =>
      topics.data.map((t) =>
        chosenTopicIds.has(t.id)
          ? { value: t.id, label: t.name, disabled: true, hint: "Already added" }
          : { value: t.id, label: t.name },
      ),
    [topics.data, chosenTopicIds],
  );

  // Ticked = picked in this dialog, or already on the profile (shown locked).
  const selected = useMemo(
    () => ({ has: (id) => picked.has(id) || chosenTopicIds.has(id) }),
    [picked, chosenTopicIds],
  );

  const pick = (ids, on) =>
    setPicked((prev) => {
      const next = new Map(prev);
      for (const id of ids) {
        if (chosenTopicIds.has(id)) continue;
        if (!on) {
          next.delete(id);
          continue;
        }
        if (next.has(id)) continue;
        const t = topics.data.find((x) => x.id === id);
        next.set(id, {
          topicId: id,
          categoryId: areaId,
          topicName: t?.name || `#${id}`,
          categoryName: areaName,
          level: levelOf(id),
        });
      }
      return next;
    });

  const setLevel = (id, level) =>
    setPicked((prev) => {
      const next = new Map(prev);
      const row = next.get(id);
      if (row) next.set(id, { ...row, level });
      return next;
    });

  const pickedList = [...picked.values()];
  // New areas = every area a picked topic sits in, plus the open area itself
  // (so an area can be added on its own), minus the ones already chosen.
  const newAreaIds = [
    ...new Set([...pickedList.map((p) => p.categoryId), areaId].filter((id) => id > 0)),
  ].filter((id) => !chosenAreaIds.has(id));
  const canSave = pickedList.length > 0 || newAreaIds.length > 0;

  const save = () => {
    onSave({ areaIds: newAreaIds, topics: pickedList });
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85vh] w-[calc(100%-2rem)] flex-col overflow-hidden p-4 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="pr-8 text-base">Add interests</DialogTitle>
          <p className="text-[11px] text-muted-foreground">
            Pick an area, tick its topics
            {rates ? " and say how well you know each one" : ""}. You can switch area
            and keep going before you save.
          </p>
        </DialogHeader>

        <div className="-mx-1 min-h-0 flex-1 space-y-3 overflow-y-auto px-1">
          <div className="space-y-1">
            <Label className="text-xs">Area</Label>
            <Select
              value={areaId ? String(areaId) : ""}
              onValueChange={(v) => setAreaId(Number(v))}
              disabled={categories.loading}
            >
              <SelectTrigger className="h-11 text-base md:h-9 md:text-sm">
                <SelectValue
                  placeholder={categories.loading ? "Loading areas…" : "Choose an area"}
                />
              </SelectTrigger>
              <SelectContent>
                {areaOptions.map((c) => (
                  <SelectItem key={c.id} value={String(c.id)}>
                    {c.name}
                    {chosenAreaIds.has(c.id) ? " (added)" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {categories.error && (
              <p className="text-xs break-words text-destructive">{categories.error}</p>
            )}
          </div>

          {areaId > 0 && (
            <div className="rounded-lg border bg-muted/30 p-2.5">
              <p className="mb-2 text-xs font-medium text-muted-foreground">
                Topics in {areaName}
              </p>
              {topics.loading && (
                <div className="space-y-1.5">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="shimmer h-9 rounded-lg" />
                  ))}
                </div>
              )}
              {topics.error && (
                <p className="text-xs break-words text-destructive">{topics.error}</p>
              )}
              {!topics.loading && !topics.error && (
                <CheckList
                  options={options}
                  selected={selected}
                  onToggle={(id, on) => pick([id], on)}
                  onToggleAll={(shown, allSelected) =>
                    pick(
                      shown.map((o) => o.value),
                      !allSelected,
                    )
                  }
                  searchable={options.length > 6}
                  searchPlaceholder={`Search ${areaName} topics…`}
                  selectAllLabel="Select all in this area"
                  emptyText={`There are no topics in ${areaName} yet. You can still add the area on its own.`}
                  listClassName="max-h-56"
                />
              )}
            </div>
          )}

          {pickedList.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-medium">
                Adding {pickedList.length} topic{pickedList.length === 1 ? "" : "s"}
              </p>
              <ul className="space-y-1.5">
                {pickedList.map((p) => (
                  <li key={p.topicId} className="rounded-lg border bg-card px-3 py-2">
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0 text-[13px] font-medium">
                        <span className="text-muted-foreground">{p.categoryName}</span>
                        <span className="px-1.5 text-primary">•</span>
                        {p.topicName}
                      </p>
                      <button
                        type="button"
                        onClick={() => pick([p.topicId], false)}
                        aria-label={`Remove ${p.topicName}`}
                        className="-mr-2 -mt-1.5 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:text-destructive"
                      >
                        <X className="size-4" />
                      </button>
                    </div>
                    {rates && (
                      <ProficiencySlider
                        compact
                        label="How well do you know it?"
                        className="mt-1 border-t pt-1.5"
                        value={p.level}
                        onChange={(v) => setLevel(p.topicId, v)}
                      />
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <DialogFooter className="flex-row justify-end gap-2">
          <Button variant="ghost" className="h-11 md:h-9" onClick={onClose}>
            Cancel
          </Button>
          <Button className="h-11 md:h-9" disabled={!canSave} onClick={save}>
            <Plus className="size-4" /> Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default InterestsManager;
