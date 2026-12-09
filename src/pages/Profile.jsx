import { useCallback, useEffect, useState } from "react";
import { MapPin, Pencil, Calendar, Mail, AlertCircle } from "lucide-react";
import PageHeader from "@/components/layout/page-header.jsx";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card.jsx";
import { Button } from "@/components/ui/button.jsx";
import { UserAvatar } from "@/components/user-avatar.jsx";
import { RoleBadge } from "@/components/role-badge.jsx";
import { InterestsManager } from "@/components/interests-manager.jsx";
import { MemberProfileEditor } from "@/components/member-profile-editor.jsx";
import { useAuth } from "@/hooks/use-auth.js";
import { getUserByRegNo } from "@/api/p2p.js";
import { useMyRegNo } from "@/hooks/use-p2p.js";
import { hasId } from "@/lib/utils.js";
import { PRIVACY_OPTIONS } from "@/api/config.js";
import { MemberActivity } from "@/components/member-activity.jsx";
import { AcceptedWork } from "@/components/accepted-work.jsx";
import { MemberReviews } from "@/components/member-reviews.jsx";
import { FieldVisibilityCard } from "@/components/field-visibility-card.jsx";
import PageContainer from "@/components/layout/page-container.jsx";

export default function Profile() {
  const { user, updateProfile } = useAuth();
  const [open, setOpen] = useState(false);

  // A member's own record, straight from MTVWUSERMASTER. Admins signed in via
  // /cpanel/login have no registration number and so no member row.
  const { regNo, loading: resolving } = useMyRegNo(user);
  const [record, setRecord] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(() => {
    if (!hasId(regNo)) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    getUserByRegNo(regNo)
      .then(setRecord)
      .catch((err) => setError(err.message || "Could not load your profile."))
      .finally(() => setLoading(false));
  }, [regNo]);

  useEffect(() => {
    load();
  }, [load]);

  // Keep the top bar and sidebar in step with a saved name/photo (FT-045).
  // Settles after one pass: once they match, nothing is dispatched.
  useEffect(() => {
    if (!record) return;
    const name = record.displayName || record.name;
    const avatar = record.avatar || null;
    if (name && (name !== user?.name || avatar !== (user?.avatar ?? null))) {
      updateProfile({ name, avatar });
    }
  }, [record, user?.name, user?.avatar, updateProfile]);

  const shown = record || user;
  const isOfferer = (record?.type || "").toUpperCase() === "OFFERER" || user.role === "offerer";

  return (
    <PageContainer>
      <PageHeader
        title="My profile"
        actions={
          hasId(regNo) ? (
            <Button onClick={() => setOpen(true)} variant="outline" size="sm" className="h-9">
              <Pencil className="size-4" /> Edit profile
            </Button>
          ) : null
        }
      />

      {!resolving && !hasId(regNo) && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border p-3">
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <p className="text-xs text-muted-foreground">
            You're signed in as an administrator, which isn't a member record — there's
            nothing here to edit. Sign in as a Seeker or Offerer to manage a profile.
          </p>
        </div>
      )}

      {error && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div className="min-w-0 flex-1">
            <p className="text-xs break-words">{error}</p>
            <Button variant="outline" size="sm" className="mt-2 h-8 text-xs" onClick={load}>
              Try again
            </Button>
          </div>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        <div className="space-y-4 md:col-span-1">
          <Card>
            <CardContent className="flex flex-col items-center p-6 text-center">
              <UserAvatar
                user={{ ...user, name: shown.displayName || shown.name, avatar: record?.avatar }}
                className="size-20"
                showStatus
              />

              {loading ? (
                <>
                  <div className="shimmer mt-3 h-5 w-32 rounded" />
                  <div className="shimmer mt-2 h-4 w-40 rounded" />
                </>
              ) : (
                <>
                  <h2 className="mt-3 text-lg font-bold">{shown.displayName || shown.name}</h2>
                  {shown.displayName && shown.displayName !== shown.name && (
                    <p className="text-xs text-muted-foreground">{shown.name}</p>
                  )}
                  <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5">
                    <RoleBadge role={isOfferer ? "offerer" : user.role} />
                    {record?.privacyLevel && (
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {record.privacyLevel} ·{" "}
                        {PRIVACY_OPTIONS.find((o) => o.value === record.privacyLevel)?.title ||
                          "Custom"}
                      </span>
                    )}
                  </div>
                  {shown.email && (
                    <p className="mt-3 inline-flex items-center gap-1.5 break-all text-xs text-muted-foreground">
                      <Mail className="size-3.5 shrink-0" /> {shown.email}
                    </p>
                  )}
                  {(shown.city || shown.country) && (
                    <p className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                      <MapPin className="size-3.5" />
                      {[shown.city, shown.country].filter(Boolean).join(", ")}
                    </p>
                  )}
                  {record?.registeredAt && (
                    <p className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <Calendar className="size-3" /> Registered{" "}
                      {new Date(record.registeredAt).toLocaleDateString()}
                    </p>
                  )}
                  {record && (
                    <MemberActivity regNo={record.id} type={record.type} className="mt-4" />
                  )}
                </>
              )}
            </CardContent>
          </Card>

          {record && (
            <FieldVisibilityCard
              regNo={record.id}
              type={record.type}
              privacyLevel={record.privacyLevel}
            />
          )}
        </div>

        <div className="space-y-4 md:col-span-2">
          {/* About me / What I help with sits at the very top (client, 2026-12-06). */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                {isOfferer ? "What I help people with" : "About me"}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {loading ? (
                <div className="shimmer h-4 w-3/4 rounded" />
              ) : (
                <p className="text-sm text-muted-foreground">
                  {record?.info || "Nothing added yet."}
                </p>
              )}
            </CardContent>
          </Card>

          {/* Order (client, 2026-11-07): areas/topics of interest first,
              reviews last. Backed by views 1703/1704 and SPs 1702/1705. */}
          {/* The type is passed so a new offerer with nothing picked yet still
              sets proficiency inside the one "Add interests" flow. */}
          <InterestsManager userId={regNo} userType={isOfferer ? "OFFERER" : record?.type} />

          {isOfferer && hasId(regNo) && <AcceptedWork offererId={regNo} />}

          {record && <MemberReviews regNo={record.id} type={record.type} own />}
        </div>
      </div>

      {hasId(regNo) && (
        <MemberProfileEditor
          open={open}
          onOpenChange={setOpen}
          regNo={regNo}
          onSaved={load}
        />
      )}
    </PageContainer>
  );
}
