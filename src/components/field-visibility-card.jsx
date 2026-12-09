import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { AlertCircle, ShieldCheck } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card.jsx";
import { Button } from "@/components/ui/button.jsx";
import { PRIVACY_FIELDS, VISIBILITY_OPTIONS } from "@/api/config.js";
import {
  listFieldVisibility,
  lockedByPrivacyLevel,
  resolveFieldVisibility,
  saveFieldVisibility,
} from "@/api/p2p.js";
import { cn, hasId } from "@/lib/utils.js";

/**
 * "Who can see what" on the member's own profile — one row per field with
 * Everyone / Accepted only / Only me. Read from view 1908, saved via SP 1909;
 * fields never saved show the default for the member's privacy option.
 */
export function FieldVisibilityCard({ regNo, type, privacyLevel }) {
  const [stored, setStored] = useState({});
  const [draft, setDraft] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    if (!hasId(regNo) || !type) return;
    setLoading(true);
    setError(null);
    listFieldVisibility({ userId: regNo, type })
      .then((s) => {
        setStored(s);
        setDraft(null);
      })
      .catch((err) => setError(err.message || "Could not load your privacy settings."))
      .finally(() => setLoading(false));
  }, [regNo, type]);

  useEffect(() => {
    load();
  }, [load]);

  const saved = useMemo(
    () => resolveFieldVisibility(privacyLevel, stored),
    [privacyLevel, stored],
  );
  const values = draft || saved;
  const dirty = PRIVACY_FIELDS.some((f) => values[f.key] !== saved[f.key]);

  const set = (key, value) => setDraft({ ...values, [key]: value });

  const save = async () => {
    setSaving(true);
    try {
      const count = await saveFieldVisibility({ userId: regNo, type, values });
      toast.success(count ? "Privacy settings saved" : "Nothing to change");
      load();
    } catch (err) {
      toast.error("Could not save privacy settings", { description: err.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="size-4 text-primary" /> Who can see what
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          Your display name, role and topics are always shown. "Accepted only" means members
          you have an accepted offer with.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
            <div className="min-w-0 flex-1">
              <p className="text-xs break-words">{error}</p>
              <Button variant="outline" size="sm" className="mt-2 h-8 text-xs" onClick={load}>
                Try again
              </Button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="space-y-2">
            {PRIVACY_FIELDS.map((f) => (
              <div key={f.key} className="shimmer h-11 rounded-lg" />
            ))}
          </div>
        ) : (
          PRIVACY_FIELDS.map((f) => {
            // Maximum privacy keeps these to the member alone — see Edit profile.
            const locked = lockedByPrivacyLevel(privacyLevel, f.key);
            return (
            <div key={f.key} className="space-y-1">
              <p className="text-xs font-medium">
                {f.label}
                {locked && (
                  <span className="ml-1.5 font-normal text-muted-foreground">
                    · Only you, set by Maximum privacy
                  </span>
                )}
              </p>
              <div
                role="radiogroup"
                aria-label={`Who can see your ${f.label.toLowerCase()}`}
                className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1"
              >
                {VISIBILITY_OPTIONS.map((o) => {
                  const active = values[f.key] === o.value;
                  return (
                    <button
                      key={o.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={saving || locked}
                      onClick={() => set(f.key, o.value)}
                      className={cn(
                        "min-h-11 rounded-md px-1 text-[11px] font-medium transition-colors md:min-h-8",
                        active
                          ? "bg-background text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground",
                        locked && !active && "cursor-not-allowed opacity-50 hover:text-muted-foreground",
                      )}
                    >
                      {o.label}
                    </button>
                  );
                })}
              </div>
            </div>
            );
          })
        )}

        {privacyLevel === "A" && !loading && (
          <p className="text-[11px] text-muted-foreground">
            You chose Maximum privacy, so your full name, photo, location, email and date
            of birth stay private. To share any of them, switch to Balanced in Edit profile.
          </p>
        )}

        {dirty && (
          <div className="flex gap-2 pt-1">
            <Button
              variant="outline"
              className="h-11 flex-1 md:h-9"
              disabled={saving}
              onClick={() => setDraft(null)}
            >
              Cancel
            </Button>
            <Button className="h-11 flex-1 md:h-9" disabled={saving} onClick={save}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </div>
        )}

        <Link
          to="/how-it-works#privacy"
          className="inline-flex min-h-11 items-center text-xs font-semibold text-primary hover:underline md:min-h-0"
        >
          See the full chart
        </Link>
      </CardContent>
    </Card>
  );
}

export default FieldVisibilityCard;
