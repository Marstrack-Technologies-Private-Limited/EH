import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { MessageCircle } from "lucide-react";
import { cn } from "@/lib/utils.js";
import { InsightsChat } from "@/pages/Insights.jsx";

const POS_KEY = "fleet-chat-launcher-pos";
const SIZE_KEY = "fleet-chat-panel-size";
const SIZE = 56;
const MARGIN = 16;

/** Any page can open the assistant: window.dispatchEvent(new Event("fleet-assistant:open")) */
export const OPEN_EVENT = "fleet-assistant:open";

const clampPos = ({ x, y }) => ({
  x: Math.min(Math.max(MARGIN, x), window.innerWidth - SIZE - MARGIN),
  y: Math.min(Math.max(MARGIN, y), window.innerHeight - SIZE - MARGIN),
});

function initialPos() {
  try {
    const p = JSON.parse(localStorage.getItem(POS_KEY) || "null");
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) return clampPos(p);
  } catch {
    // ignore
  }
  return clampPos({ x: window.innerWidth - SIZE - 24, y: window.innerHeight - SIZE - 24 });
}

/**
 * Floating fleet assistant.
 * - Round launcher: drag it anywhere (position remembered), tap to open.
 * - Panel: "side" (right-hand panel) or "large" (big centred window with the
 *   history sidebar) — toggled from the panel header, choice remembered.
 * - The chat stays mounted while closed, so the conversation survives.
 * `force` shows it even on /insights (used by the "Website bot" mode there).
 */
export default function FleetChatWidget({ force = false }) {
  const { pathname } = useLocation();
  // ?assistant=open opens the panel straight away (handy for links / demos).
  const startOpen = new URLSearchParams(window.location.search).get("assistant") === "open";
  const [open, setOpen] = useState(startOpen);
  const [mounted, setMounted] = useState(startOpen);
  const [size, setSize] = useState(() => (localStorage.getItem(SIZE_KEY) === "large" ? "large" : "side"));
  const [pos, setPos] = useState(initialPos);
  const drag = useRef(null);

  const openPanel = useCallback(() => {
    setMounted(true);
    setOpen(true);
  }, []);

  const toggleSize = useCallback(() => {
    setSize((s) => {
      const next = s === "large" ? "side" : "large";
      localStorage.setItem(SIZE_KEY, next);
      return next;
    });
  }, []);

  useEffect(() => {
    const onResize = () => setPos((p) => clampPos(p));
    window.addEventListener("resize", onResize);
    window.addEventListener(OPEN_EVENT, openPanel);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener(OPEN_EVENT, openPanel);
    };
  }, [openPanel]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const onPointerDown = useCallback(
    (e) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { sx: e.clientX, sy: e.clientY, ox: pos.x, oy: pos.y, moved: false };
    },
    [pos],
  );

  const onPointerMove = useCallback((e) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < 6) return; // a tap, not a drag
    d.moved = true;
    setPos(clampPos({ x: d.ox + dx, y: d.oy + dy }));
  }, []);

  const onPointerUp = useCallback(() => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.moved) {
      setPos((p) => {
        localStorage.setItem(POS_KEY, JSON.stringify(p));
        return p;
      });
    } else openPanel();
  }, [openPanel]);

  // The full-page assistant has its own screen (unless the page asks for the widget).
  if (!force && pathname.startsWith("/insights")) return null;

  const large = size === "large";

  return (
    <>
      {mounted && large && open && (
        <div className="fixed inset-0 z-40 hidden bg-black/30 backdrop-blur-[1px] sm:block" onClick={() => setOpen(false)} aria-hidden="true" />
      )}
      {mounted && (
        <div
          role="dialog"
          aria-label="Fleet insights assistant"
          aria-hidden={!open}
          className={cn(
            "fixed z-50 overflow-hidden bg-background shadow-2xl transition-all duration-300",
            large
              ? "inset-0 sm:inset-6 sm:rounded-2xl sm:border lg:inset-x-[8vw] lg:inset-y-8"
              : "inset-y-0 right-0 w-full border-l sm:w-[440px]",
            open ? "translate-x-0 opacity-100" : large ? "pointer-events-none scale-95 opacity-0" : "pointer-events-none translate-x-full",
          )}
        >
          <InsightsChat variant={large ? "large" : "panel"} onClose={() => setOpen(false)} onToggleSize={toggleSize} />
        </div>
      )}
      <button
        type="button"
        aria-label="Open fleet assistant"
        title="Fleet assistant — drag to move"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openPanel();
          }
        }}
        style={{ left: pos.x, top: pos.y, width: SIZE, height: SIZE, touchAction: "none" }}
        className={cn(
          "fixed z-[60] grid cursor-grab place-items-center rounded-full bg-gradient-to-br from-primary to-primary/70 text-primary-foreground shadow-lg ring-4 ring-background transition-transform hover:scale-105 active:cursor-grabbing",
          open && "hidden", // the open panel has its own close button
        )}
      >
        <MessageCircle className="size-6" />
      </button>
    </>
  );
}
