import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getMemberActivity } from "@/api/p2p.js";
import { hasId, cn } from "@/lib/utils.js";

/**
 * A member's track record as three small tiles — the numbers that tell the
 * other side whether this person is genuine (client, 2026-10-30).
 *
 *  - seeker:  requests posted · offers they accepted · ratings given
 *  - offerer: offers seekers accepted · ratings received · average stars
 *
 * Shown on their public profile, their own profile and their dashboard.
 */
export function MemberActivity({ regNo, type, className, linked = false }) {
  const [activity, setActivity] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!hasId(regNo) || !type) return;
    let cancelled = false;
    setLoading(true);
    getMemberActivity({ regNo, type })
      .then((a) => !cancelled && setActivity(a))
      .catch(() => !cancelled && setActivity(null))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [regNo, type]);

  const isOfferer = String(type).toUpperCase() === "OFFERER";
  // The third entry is where the tile goes when `linked` (the member's own
  // dashboard only — on someone else's profile the numbers are just numbers).
  const tiles = isOfferer
    ? [
        ["Offers accepted", activity?.accepted, "/requests?status=accepted"],
        ["Ratings received", activity?.ratingsReceived, "/reviews"],
        [
          "Average stars",
          activity?.averageStars != null ? activity.averageStars.toFixed(1) : activity ? "—" : null,
          "/reviews",
        ],
      ]
    : [
        ["Requests posted", activity?.raised, "/seek-assistance?tab=list"],
        ["Offers accepted", activity?.accepted, "/seek-assistance?tab=list"],
        ["Ratings given", activity?.ratingsGiven, "/profile"],
      ];

  if (!loading && !activity) return null;

  return (
    <dl className={cn("grid w-full grid-cols-3 gap-1.5", className)}>
      {tiles.map(([label, value, to]) => (
        <ActivityTile
          key={label}
          label={label}
          value={value}
          loading={loading}
          to={linked ? to : undefined}
        />
      ))}
    </dl>
  );
}

/**
 * One small number tile. Shared with the dashboards so every tile there is the
 * same size and font (client, 2026-12-06). Must sit inside a <dl>.
 */
export function ActivityTile({ label, value, loading, to }) {
  const body = (
    <>
      {loading ? (
        <div className="shimmer mx-auto h-5 w-6 rounded" />
      ) : (
        <dd className="text-base font-bold">{value ?? 0}</dd>
      )}
      <dt className="text-[10px] leading-tight text-muted-foreground">{label}</dt>
    </>
  );
  const tile = "rounded-lg bg-muted/60 px-1 py-2 text-center";
  return to ? (
    <Link to={to} className={cn(tile, "min-h-11 transition-colors hover:bg-primary/10")}>
      {body}
    </Link>
  ) : (
    <div className={tile}>{body}</div>
  );
}

export default MemberActivity;
