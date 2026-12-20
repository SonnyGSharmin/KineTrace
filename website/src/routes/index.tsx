import { createFileRoute } from "@tanstack/react-router";
import { useEffect } from "react";
import { StickyNav } from "@/components/StickyNav";
import { HeroCarousel } from "@/components/HeroCarousel";
import { Footer } from "@/components/Footer";
import { ContactSection } from "@/components/ContactSection";

export const Route = createFileRoute("/")({
  component: Index,
});

const phases = [
  {
    name: "Choose a recording", tag: "Step 01",
    desc: "Start with the two synthetic trials, import a timestamped sensor log or record on a compatible phone. Loading your first trial clears the simulations.",
    meta: ["CSV and JSON", "Phone motion sensors", "Local processing"],
  },
  {
    name: "Check the timing", tag: "Step 02",
    desc: "A missing sample can distort a frequency estimate. Inspect the measured sample rate, largest gap and timing variation before comparing signals.",
    meta: ["20–500 Hz", "4 seconds minimum", "Input units required"],
  },
  {
    name: "Find a change", tag: "Step 03",
    desc: "In the demo, the whole recording peaks at 2 Hz. Select the window starting at 10 seconds to inspect a short 5 Hz burst. Compare its power with the trial without the burst.",
    meta: ["Overlapping windows", "Three-axis power", "RMS jerk"],
  },
  {
    name: "Compare and export", tag: "Step 04",
    desc: "Compare two trials or build a baseline from three separate recordings. Save session summaries to compare later measurements with that baseline.",
    meta: ["Paired trials", "Session history", "CSV and JSON"],
  },
];

function Index() {
  useEffect(() => {
    const cleanUrl = window.location.pathname + window.location.search;
    if (window.location.hash) window.history.replaceState(null, "", cleanUrl);

    let target: string | null = null;
    try {
      target = sessionStorage.getItem("kt-scroll-target");
      if (target) sessionStorage.removeItem("kt-scroll-target");
    } catch {}

    if (target) {
      setTimeout(() => {
        document.getElementById(target)?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 150);
      return;
    }

    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, []);

  return (
    <>
      <div className="relative min-h-screen bg-background text-foreground">

        <header className="px-6 pt-8 md:px-12 md:pt-10">
          <div className="font-mono text-xs tracking-tight">kinetrace · research fork</div>
        </header>

        <section id="overview" className="scroll-mt-24 px-6 pt-24 pb-16 md:px-12 md:pt-32 md:pb-24">
          <div className="mx-auto max-w-3xl text-center animate-fade-up">
            <h1 className="font-display text-5xl leading-[1.05] tracking-tight md:text-7xl">
              KineTrace
            </h1>
            <p className="mt-4 max-w-2xl mx-auto text-base leading-relaxed text-foreground/70 md:text-lg">
              Explore how motion changes over time. Compare recordings, inspect short bursts of movement and measure their frequencies in your browser.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <a
                href="/lab/index.html"
                className="inline-flex items-center gap-2 rounded-full bg-foreground px-5 py-2.5 text-sm font-medium text-background transition-transform hover:-translate-y-0.5"
              >
                <i className="bi bi-box-arrow-up-right" aria-hidden />
                Open Signal Lab
              </a>
              <a
                href="#method"
                className="inline-flex items-center gap-2 rounded-full border border-hairline px-5 py-2.5 text-sm font-medium transition-colors hover:bg-foreground hover:text-background"
              >
                How it works
              </a>
            </div>
          </div>
        </section>

        <StickyNav />

        <section className="px-6 pt-4 md:px-12">
          <div className="mx-auto max-w-6xl">
            <HeroCarousel />
          </div>
        </section>

        <section id="about" className="scroll-mt-24 px-6 pt-28 md:px-12">
          <div className="mx-auto max-w-6xl">
            <h2 className="font-display text-4xl md:text-5xl">Why KineTrace?</h2>
            <div className="mt-8 max-w-3xl space-y-5 leading-relaxed text-foreground/80">
              <p>A single number can hide a change that lasts only a few seconds. Signal Lab lets you inspect the samples behind each measurement and repeat the analysis with a different filter.</p>
              <p>This research fork builds on Advait Patel’s KineTrace. Its measurements describe sensor motion. They do not diagnose disease or estimate a person’s future risk of falling.</p>
              <div className="flex flex-wrap gap-5 text-sm underline underline-offset-4">
                <a href="https://github.com/SonnyGSharmin/KineTrace/blob/main/research/gravity-frame.md">Activity recognition experiment</a>
                <a href="https://github.com/SonnyGSharmin/KineTrace">Research fork on GitHub</a>
                <a href="https://github.com/advaitpatel-official/KineTrace">Original repository</a>
                <a href="/files/KineTrace_Project_Outline.pdf">Original project outline</a>
              </div>
            </div>
          </div>
        </section>

        <section id="method" className="scroll-mt-24 pt-28">
          <div className="mx-auto max-w-6xl px-6 md:px-12">
            <h2 className="font-display text-4xl md:text-5xl">How It Works</h2>
          </div>
          <div className="mt-10 hairline-t hairline-b">
            {phases.map((p) => (
              <a
                key={p.name}
                href="/lab/index.html"
                className="group block w-full border-b border-hairline last:border-b-0 transition-colors hover:bg-foreground/4"
              >
                <div className="mx-auto grid max-w-6xl grid-cols-1 gap-4 px-6 py-8 md:grid-cols-12 md:gap-6 md:px-12 md:py-10">
                  <div className="md:col-span-4">
                    <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
                      {p.tag}
                    </div>
                    <div className="mt-2 font-display text-3xl md:text-4xl">{p.name}</div>
                  </div>
                  <div className="md:col-span-6">
                    <p className="text-base leading-relaxed text-foreground/80 md:text-lg">
                      {p.desc}
                    </p>
                    <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1 font-mono text-xs text-muted-foreground">
                      {p.meta.map((m) => (
                        <li key={m}>{m}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="flex items-start justify-end md:col-span-2">
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-hairline transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5">
                      <i className="bi bi-arrow-up-right text-[13px]" aria-hidden />
                    </span>
                  </div>
                </div>
              </a>
            ))}
          </div>
        </section>

        <section id="ksi" className="mx-auto max-w-6xl scroll-mt-24 px-6 py-24 md:px-12">
          <h2 className="font-display text-4xl md:text-5xl">Try the two trials</h2>
          <p className="mt-4 max-w-2xl text-foreground/75">
            The demo includes both recordings, so you can compare them immediately. You can also explore the original visualizations in the legacy analyzer.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-4">
            <a href="/lab/index.html" className="rounded-full bg-foreground px-5 py-3 text-sm text-background">Open Signal Lab</a>
            <a href="/analyzer" className="rounded-full border border-hairline px-5 py-3 text-sm">Legacy analyzer</a>
          </div>
        </section>
        <ContactSection />
        <Footer />
      </div>
    </>
  );
}
