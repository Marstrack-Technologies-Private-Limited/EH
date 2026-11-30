import { useCallback, useState } from "react";
import { Fuel, MapPinned, Maximize2, MessageCircle, Phone, ShieldCheck, Sparkles, Truck, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button.jsx";
import { cn } from "@/lib/utils.js";
import { InsightsChat } from "@/pages/Insights.jsx";
import FleetChatWidget, { OPEN_EVENT } from "@/components/fleet-chat-widget.jsx";

const MODE_KEY = "fleet-insights-mode";

/** Full page ⇄ Website bot. */
function ModeToggle({ mode, onChange, className }) {
  const opt = (value, Icon, label) => (
    <button
      type="button"
      onClick={() => onChange(value)}
      aria-pressed={mode === value}
      title={label}
      className={cn(
        "flex min-h-9 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-full px-2 text-xs font-medium transition-colors",
        mode === value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
      )}
    >
      <Icon className="size-3.5" />
      <span className="max-sm:sr-only">{label}</span>
    </button>
  );
  return (
    <div role="group" aria-label="View" className={cn("flex rounded-full bg-muted p-1", className)}>
      {opt("full", Maximize2, "Full page")}
      {opt("widget", MessageCircle, "Website bot")}
    </div>
  );
}

const openAssistant = () => window.dispatchEvent(new Event(OPEN_EVENT));

/** Placeholder company website — shows how the chat bubble sits on a normal site. */
function SampleSite({ toggle }) {
  const services = [
    { icon: Truck, title: "Long-haul transport", text: "Bulk, bridging and export loads across the region, tracked from loading to offloading." },
    { icon: Fuel, title: "Tanker operations", text: "Fuel and gasoil tankers on fixed corridors with trip costs controlled per route." },
    { icon: Wrench, title: "In-house workshop", text: "Our own workshop keeps every truck serviced, with breakdown recovery on the road." },
  ];
  const corridors = ["Durban ⇄ Kolwezi", "Dar es Salaam ⇄ Lubumbashi", "Beira ⇄ Lusaka", "Richards Bay ⇄ Tenke"];
  return (
    <div className="min-h-dvh bg-background">
      <header className="sticky top-0 z-30 border-b bg-background/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3">
          <span className="flex items-center gap-2 font-semibold">
            <span className="grid size-8 place-items-center rounded-lg bg-primary text-primary-foreground"><Truck className="size-4" /></span>
            <span className="max-sm:hidden">Sample Haulage Co.</span>
          </span>
          <nav className="ml-6 hidden gap-5 text-sm text-muted-foreground md:flex">
            <a href="#services" className="hover:text-foreground">Services</a>
            <a href="#corridors" className="hover:text-foreground">Corridors</a>
            <a href="#contact" className="hover:text-foreground">Contact</a>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {toggle}
            <Button size="sm" className="min-h-9 rounded-full max-sm:px-3" onClick={openAssistant}>
              <Sparkles /> <span className="max-sm:sr-only">Ask the assistant</span>
            </Button>
          </div>
        </div>
      </header>

      {/* 1 · Hero */}
      <section className="bg-gradient-to-b from-primary/10 to-background">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-14 md:grid-cols-2 md:items-center md:py-20">
          <div>
            <p className="mb-3 text-sm font-medium text-primary">Sample website · placeholder content</p>
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Moving freight across Southern and Central Africa</h1>
            <p className="mt-4 text-muted-foreground">
              Ask our assistant about routes, trucks, income, breakdowns or delays — it answers from the live fleet data.
            </p>
            <div className="mt-6 flex flex-wrap gap-2">
              <Button className="min-h-11 rounded-full px-5" onClick={openAssistant}><MessageCircle />Chat with the assistant</Button>
              <Button variant="outline" className="min-h-11 rounded-full px-5" asChild><a href="#services">Our services</a></Button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {["Live trip tracking", "Route profitability", "Workshop & breakdowns", "Delivery performance"].map((t, i) => (
              <div key={t} className={cn("rounded-2xl border bg-background p-4 shadow-sm", i % 2 && "translate-y-4")}>
                <ShieldCheck className="mb-2 size-5 text-primary" />
                <p className="text-sm font-medium">{t}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 2 · Services */}
      <section id="services" className="mx-auto max-w-6xl px-4 py-14">
        <h2 className="text-2xl font-semibold tracking-tight">Services</h2>
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {services.map(({ icon: Icon, title, text }) => (
            <div key={title} className="rounded-2xl border p-5">
              <Icon className="mb-3 size-6 text-primary" />
              <p className="font-medium">{title}</p>
              <p className="mt-1 text-sm text-muted-foreground">{text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 3 · Corridors */}
      <section id="corridors" className="bg-muted/40">
        <div className="mx-auto max-w-6xl px-4 py-14">
          <h2 className="text-2xl font-semibold tracking-tight">Main corridors</h2>
          <ul className="mt-6 grid gap-3 sm:grid-cols-2">
            {corridors.map((c) => (
              <li key={c} className="flex items-center gap-3 rounded-xl border bg-background p-4">
                <MapPinned className="size-5 shrink-0 text-primary" />
                <span className="text-sm font-medium">{c}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* 4 · Contact */}
      <section id="contact" className="mx-auto max-w-6xl px-4 py-14">
        <div className="flex flex-col items-start gap-4 rounded-2xl border p-6 sm:flex-row sm:items-center">
          <Phone className="size-6 text-primary" />
          <div className="flex-1">
            <p className="font-medium">Talk to our operations team</p>
            <p className="text-sm text-muted-foreground">Or ask the assistant — tap the chat bubble in the corner.</p>
          </div>
          <Button className="min-h-11 rounded-full px-5" onClick={openAssistant}><MessageCircle />Open assistant</Button>
        </div>
      </section>
      <footer className="border-t py-6 text-center text-xs text-muted-foreground">Sample website — placeholder content.</footer>
    </div>
  );
}

/** /insights — the assistant as a full page, or as a chat bubble on a website. */
export default function InsightsPage() {
  const [mode, setMode] = useState(() => (localStorage.getItem(MODE_KEY) === "widget" ? "widget" : "full"));
  const change = useCallback((m) => {
    localStorage.setItem(MODE_KEY, m);
    setMode(m);
  }, []);
  const toggle = <ModeToggle mode={mode} onChange={change} />;

  if (mode === "widget") {
    return (
      <>
        <SampleSite toggle={toggle} />
        <FleetChatWidget force />
      </>
    );
  }
  return <InsightsChat variant="page" toolbar={toggle} />;
}
