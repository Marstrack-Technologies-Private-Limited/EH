import { useEffect } from "react";
import { Navigate, Outlet } from "react-router-dom";
import { useAuth, SIGN_OUT_KEY } from "@/hooks/use-auth.js";
import SidebarNav from "./sidebar-nav.jsx";
import BottomNav from "./bottom-nav.jsx";
import TopNav from "./top-nav.jsx";

/**
 * Sign this tab out when another tab signs the same member out (FT-029).
 * The `storage` event only fires in the OTHER tabs, never the one that wrote.
 */
function useCrossTabSignOut(userId, logout) {
  useEffect(() => {
    if (!userId) return undefined;
    const onStorage = (e) => {
      if (e.key !== SIGN_OUT_KEY || !e.newValue) return;
      try {
        if (JSON.parse(e.newValue)?.id === userId) logout({ broadcast: false });
      } catch {
        /* malformed value — ignore */
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [userId, logout]);
}

export default function AppLayout() {
  const { isAuthenticated, user, logout } = useAuth();
  useCrossTabSignOut(user?.id, logout);

  if (!isAuthenticated) return <Navigate to="/login" replace />;

  // Navigation by breakpoint:
  //   desktop — left sidebar carries brand + menus, top bar carries the user
  //   mobile  — top bar carries brand + user, bottom bar carries the menus
  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <SidebarNav />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopNav />
        <main className="flex-1 overflow-y-auto scrollbar-thin pb-20 md:pb-0">
          <Outlet />
        </main>
      </div>
      <BottomNav />
    </div>
  );
}
