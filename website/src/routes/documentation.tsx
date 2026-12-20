import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState, useEffect } from "react";
import { StickyNav } from "@/components/StickyNav";
import { useIsMobile } from "@/hooks/use-mobile";
import { Footer } from "@/components/Footer";

export const Route = createFileRoute("/documentation")({
  component: Documentation,
  head: () => ({
    meta: [
      { name: 'robots', content: 'noindex, nofollow' },
    ],
  }),
});

type DocPage = {
  id: string; title: string; eyebrow: string; summary: string; icon: string;
  body: Array<{ heading: string; copy: string[]; codeBlock?: string; button?: { label: string; href: string; icon?: string } }>;
};

type DocGroup = { id: string; title: string; icon: string; pages: DocPage[]; };

const homePage: DocPage = {
  "id": "docs-home",
  "title": "Signal Lab",
  "eyebrow": "Getting started",
  "summary": "This fork compares phone and wearable motion recordings directly in your browser.",
  "icon": "bi-book",
  "body": [
    {
      "heading": "Run the two-trial demo",
      "copy": [
        "On the Windows tab, select 10.00–13.98 seconds. The selected trace shows a short oscillation with a peak at 5 Hz. The full recording still peaks at 2 Hz.",
        "Open Compare trials and swap recordings. The 5 Hz burst is the only deliberate change between these two synthetic signals."
      ]
    },
    {
      "heading": "Bring your own recording",
      "copy": [
        "Import one trial, select its acceleration units and assign the activity if known. Loading a real trial clears both examples. You can also record from compatible phone browsers.",
        "Use Compare trials to add a reference. Both recordings use the same filter and remain in memory until replaced, reset or reloaded.",
        "For repeated recordings, select Sessions and add three separate trials to establish a baseline. Use the same person, activity, setup and filter. Save the series before reloading. You can reopen its summaries after importing a real trial."
      ]
    },
    {
      "heading": "What the measurements mean",
      "copy": [
        "These are descriptions of motion at the sensor. They do not establish disease, balance impairment or future fall risk."
      ]
    }
  ]
};

const docGroups: DocGroup[] = [
  {
    "id": "importing",
    "title": "Collecting a trial",
    "icon": "bi-upload",
    "pages": [
      {
        "id": "file-formats",
        "title": "File formats",
        "eyebrow": "Data",
        "summary": "Use one recording per CSV, TXT or JSON file.",
        "icon": "bi-book",
        "body": [
          {
            "heading": "Required columns",
            "copy": [
              "Use timestamp_ms, ax, ay and az. Time must increase strictly in milliseconds. Set acceleration to g or m/s². Supply gx, gy and gz together or omit all three. Include at least four seconds of samples. The file size limit is 32 MiB and the sample limit is 250,000.",
              "For CSV and TXT, use a header and one comma-separated record per line. For JSON, use an array of frame objects. The report JSON is a summary and cannot be imported as a recording. For an original MotionSense A_DeviceMotion_data CSV, select the MotionSense preset. This reconstructs a nominal 50 Hz clock from the sample index."
            ]
          },
          {
            "heading": "Sampling",
            "copy": [
              "Signal Lab accepts rates from 20 through 500 Hz and checks for large gaps or irregular timing. Use Signal quality to inspect the measured rate and interval jitter."
            ]
          }
        ]
      },
      {
        "id": "phone",
        "title": "Phone capture",
        "eyebrow": "Data",
        "summary": "Use Record in a secure, supported phone browser.",
        "icon": "bi-book",
        "body": [
          {
            "heading": "What gets recorded",
            "copy": [
              "Choose a duration and allow time to position the phone. The optional delay starts after permission is granted. If prompted, allow motion access. Keep the page visible and the screen on. The device sets its own sample rate.",
              "The accelerometer includes gravity. Rotation is recorded in radians per second only when all samples supply it. A skipped or interrupted session can fail quality checks."
            ]
          },
          {
            "heading": "Device placement",
            "copy": [
              "Keep the device, placement, task and duration consistent across paired trials. A pocket sensor observes a different location from a wrist sensor."
            ]
          }
        ]
      }
    ]
  },
  {
    "id": "processing",
    "title": "Measurements",
    "icon": "bi-activity",
    "pages": [
      {
        "id": "filters",
        "title": "Filters and metrics",
        "eyebrow": "Analysis",
        "summary": "The same processing settings apply to the active and reference trials.",
        "icon": "bi-book",
        "body": [
          {
            "heading": "Waveform and filtering",
            "copy": [
              "Choose X, Y, Z or vector magnitude. Small timing variations are corrected by linear interpolation before optional filtering. The median uses three samples. The 8 Hz Butterworth low-pass is applied once in each direction."
            ]
          },
          {
            "heading": "Acceleration and jerk",
            "copy": [
              "Subtract each axis mean before calculating the RMS vector acceleration. Jerk RMS uses the differences of consecutive acceleration vectors divided by their time interval."
            ]
          },
          {
            "heading": "Frequency spectrum",
            "copy": [
              "Each four-second segment uses a Hann taper. The power spectrum sums power across axes. Peak is the strongest bin between 0.5 and 8 Hz. The share is the fraction of that band’s power between 3 and 8 Hz.",
              "Choose a column in Frequency over time to zoom the waveform and spectrum together. The four summary measurements continue to describe the whole trial. Darker bands indicate greater power relative to the strongest bin in this recording."
            ]
          }
        ]
      },
      {
        "id": "export",
        "title": "Export and privacy",
        "eyebrow": "Analysis",
        "summary": "Use Export to save a copy before leaving the page.",
        "icon": "bi-book",
        "body": [
          {
            "heading": "File choices",
            "copy": [
              "JSON includes processing settings, metrics and spectra. CSV exports provide either window metrics or the original sensor columns. Raw data can be sensitive. Keep recordings and identities out of public repositories.",
              "The standalone lab makes no network requests for analysis. It never uploads trials or stores them in browser storage. Your downloaded files remain on your device."
            ]
          }
        ]
      }
    ]
  },
  {
    "id": "analyzer",
    "title": "Original project",
    "icon": "bi-clock-history",
    "pages": [
      {
        "id": "legacy",
        "title": "Legacy analyzer",
        "eyebrow": "Prototype",
        "summary": "The legacy analyzer keeps the earlier waveform, playback, histogram and orientation views.",
        "icon": "bi-book",
        "body": [
          {
            "heading": "Assumptions",
            "copy": [
              "Use acceleration in g at 50 Hz. If timestamp_ms is absent, this view assigns a 20 ms interval. Files replace the previous trial. The display presets illustrate changes to a score and do not implement the named filters.",
              "The historical KSI and CSI are unvalidated heuristics. Use Signal Lab for timestamp-aware measurements. The inherited backend scripts are separate from both browser analysis paths in this fork."
            ]
          },
          {
            "heading": "Original documentation",
            "copy": [
              "Read the upstream project for historical methods. The linked project outline describes research goals, including some methods that the original implementation does not provide."
            ]
          }
        ]
      }
    ]
  }
];

const allPages = [homePage, ...docGroups.flatMap(g => g.pages)];

function Documentation() {
  const [activeId, setActiveId] = useState(homePage.id);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    importing: true, usecases: true, processing: true, analyzer: true, exporting: true, tabs: true, backend: true
  });
  const [searchQuery, setSearchQuery] = useState("");
  const isMobile = useIsMobile();

  const activePage = useMemo(() => allPages.find(p => p.id === activeId) ?? homePage, [activeId]);

  const searchResults = useMemo(() => {
    if (!searchQuery.trim()) return [];
    const q = searchQuery.trim().toLowerCase();
    return allPages.filter(p =>
      p.title.toLowerCase().includes(q) ||
      p.summary.toLowerCase().includes(q) ||
      p.body.some(s => s.heading.toLowerCase().includes(q) || s.copy.some(c => c.toLowerCase().includes(q)))
    );
  }, [searchQuery]);

  const handleSidebarPageClick = (id: string) => {
    setActiveId(id);
    window.location.hash = id;
    if (isMobile) setSidebarOpen(false);
  };

  useEffect(() => {
    const handleHash = () => {
      const hash = window.location.hash;
      if (hash) {
        const id = hash.replace('#', '');
        const page = allPages.find(p => p.id === id);
        if (page) setActiveId(id);
      }
    };
    handleHash();
    window.addEventListener("hashchange", handleHash);
    return () => window.removeEventListener("hashchange", handleHash);
  }, []);

  useEffect(() => {
    if (!sidebarOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSidebarOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [sidebarOpen]);

  useEffect(() => {
    if (sidebarOpen && isMobile) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => { document.body.style.overflow = ""; };
  }, [sidebarOpen, isMobile]);

  const sidebarNav = (
    <nav className="-mx-0.5 px-0.5 py-4 space-y-4">
      <button
        type="button" onClick={() => handleSidebarPageClick(homePage.id)}
        className={`flex w-full items-center gap-3 rounded-md px-3 py-1.5 text-left text-xs transition-colors shadow-none ${
          activeId === homePage.id ? "bg-foreground text-background" : "text-foreground/75 hover:bg-foreground/5"
        }`}
      >
        <i className={`bi ${homePage.icon}`} /> Home
      </button>

      {docGroups.map((group) => {
        const isOpen = openGroups[group.id];
        return (
          <div key={group.id} className="space-y-1">
            <button
              type="button"
              onClick={() => setOpenGroups(curr => ({ ...curr, [group.id]: !curr[group.id] }))}
              className="flex w-full items-center justify-between rounded-md px-3 py-1 text-left font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground hover:text-foreground shadow-none"
            >
              <span className="flex items-center gap-2"><i className={`bi ${group.icon}`} />{group.title}</span>
              <i className={`bi bi-chevron-down text-[8px] transition-transform ${isOpen ? "rotate-180" : ""}`} />
            </button>
            {isOpen && (
              <div className="space-y-0.5 pl-2 border-l border-hairline ml-3">
                {group.pages.map((page) => (
                  <button
                    key={page.id} type="button" onClick={() => handleSidebarPageClick(page.id)}
                    className={`flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-xs transition-colors shadow-none ${
                      activeId === page.id ? "bg-foreground text-background" : "text-foreground/70 hover:bg-foreground/3 hover:text-foreground"
                    }`}
                  >
                    {page.title}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );

  return (
    <div className="relative min-h-screen bg-background text-foreground shadow-none selection:bg-foreground selection:text-background">
      <header className="flex items-center justify-between gap-4 px-6 pt-8 md:px-12 md:pt-10">
        <Link to="/" className="inline-flex items-center gap-2 font-mono text-xs tracking-tight hover:underline">
          <i className="bi bi-arrow-left" /> kinetrace
        </Link>
        <div className="flex items-center gap-3">
          {isMobile && (
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open docs navigation"
              className="flex h-8 w-8 items-center justify-center rounded-full text-foreground/60 transition-colors hover:bg-foreground/10 hover:text-foreground"
            >
              <i className="bi bi-list text-base" aria-hidden />
            </button>
          )}
          {!isMobile && (
            <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
              Docs
            </div>
          )}
        </div>
      </header>

      <StickyNav />

      <main className="mx-auto grid max-w-7xl grid-cols-1 gap-10 px-6 pt-14 pb-24 md:grid-cols-[280px_1fr] md:px-12 md:pt-20">
        {}
        <aside className="hidden md:block md:sticky md:top-28 md:h-[calc(100vh-8rem)] md:overflow-y-auto md:overflow-visible after:pointer-events-none after:sticky after:bottom-0 after:z-20 after:block after:h-10 after:bg-linear-to-t after:from-background after:to-transparent before:pointer-events-none before:sticky before:top-0 before:z-20 before:block before:h-16 before:-mb-16 before:bg-linear-to-b before:from-background before:to-transparent [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-foreground/15 [&::-webkit-scrollbar-thumb]:border-2 [&::-webkit-scrollbar-thumb]:border-background [&::-webkit-scrollbar-thumb]:hover:bg-foreground/30">
          <div className="p-1.25 pr-2">
          <div className="sticky top-0 z-30 -mx-1.25 -mt-1.25 px-1.25 pt-1.25">
            <div className="relative p-0.5">
              <input
                type="text"
                placeholder="Search docs..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full rounded-full border border-hairline backdrop-blur-md bg-background/60 px-3 py-1 font-mono text-[10px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-foreground/20"
              />
              {searchQuery && (
              <div className="absolute top-full mt-2 left-3 w-[calc(100%-22px)] bg-background border border-hairline rounded-xl shadow-2xl max-h-48 overflow-y-auto z-50">
                  {searchResults.length === 0 ? (
                    <div className="p-3 text-[10px] text-muted-foreground font-mono">No results found</div>
                  ) : (
                    <div className="divide-y divide-hairline">
                      {searchResults.slice(0, 8).map(p => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setSearchQuery("");
                            setSidebarOpen(false);
                            handleSidebarPageClick(p.id);
                          }}
                          className="w-full text-left px-3 py-2 hover:bg-foreground/5 transition-colors"
                        >
                          <div className="text-[11px] font-medium text-foreground">{p.title}</div>
                          <div className="text-[9px] text-muted-foreground line-clamp-1">{p.summary}</div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
          <div className="mt-0">
            {sidebarNav}
          </div>
          </div>
        </aside>

        {}
        <div
          aria-hidden={!sidebarOpen}
          {...(!sidebarOpen ? { inert: true } : {})}
          className={`fixed inset-0 z-60 md:hidden transition-all duration-300 ${
            sidebarOpen ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"
          }`}
        >
          <div className="absolute inset-0 bg-black/40" onClick={() => setSidebarOpen(false)} />
          <div className={`absolute left-0 top-0 flex h-full w-72 max-w-[85vw] flex-col bg-background border-r border-hairline shadow-2xl transition-transform duration-300 ease-out ${
            sidebarOpen ? "translate-x-0" : "-translate-x-full"
          }`}>
          <div className="border-b border-hairline px-4 pt-4 pb-3 space-y-3">
            <div className="relative">
              <input
                type="text"
                placeholder="Search docs..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full rounded-full border border-hairline bg-background px-3 py-1 font-mono text-[10px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-foreground/20"
              />
              {searchQuery && (
                <div className="absolute top-full mt-2 left-2 w-[calc(100%-16px)] bg-background border border-hairline rounded-xl shadow-2xl max-h-64 overflow-y-auto z-50">
                  {searchResults.length === 0 ? (
                    <div className="p-3 text-[10px] text-muted-foreground font-mono">No results found</div>
                  ) : (
                    <div className="divide-y divide-hairline">
                      {searchResults.slice(0, 8).map(p => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setSearchQuery("");
                            setSidebarOpen(false);
                            handleSidebarPageClick(p.id);
                          }}
                          className="w-full text-left px-3 py-2 hover:bg-foreground/5 transition-colors"
                        >
                          <div className="text-[11px] font-medium text-foreground">{p.title}</div>
                          <div className="text-[9px] text-muted-foreground line-clamp-1">{p.summary}</div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">Documentation</span>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                aria-label="Close docs navigation"
                className="flex h-7 w-7 items-center justify-center rounded-full text-foreground/60 transition-colors hover:bg-foreground/10 hover:text-foreground"
              >
                <i className="bi bi-x text-sm" aria-hidden />
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto px-4 pb-6">
            {sidebarNav}
          </div>
          </div>
        </div>

        <article className="min-w-0 animate-fade-up space-y-8">
          <a className="inline-flex items-center rounded-full bg-foreground px-5 py-2 text-sm text-background" href="/lab/index.html">
            Open Signal Lab
          </a>
          <div>
            <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">{activePage.eyebrow}</span>
            <h1 className="mt-2 font-display text-4xl tracking-tight md:text-5xl">{activePage.title}</h1>
            <p className="mt-4 max-w-2xl text-sm leading-relaxed text-foreground/70">{activePage.summary}</p>
          </div>

          <div className="divide-y divide-hairline border-t border-hairline">
            {activePage.body.map((section, sIdx) => (
              <div key={sIdx} className="py-6 space-y-3">
                <h3 className="font-display text-xl tracking-tight">{section.heading}</h3>
                <div className="space-y-3 text-xs md:text-sm leading-relaxed text-foreground/80">
                  {section.copy.map((p, pIdx) => <p key={pIdx}>{p}</p>)}
                </div>
                {section.codeBlock && (
                  <pre className="p-4 bg-foreground/2 border border-hairline rounded-lg font-mono text-xs overflow-x-auto text-foreground/90 select-all">
                    <code>{section.codeBlock}</code>
                  </pre>
                )}
                {section.button && (
                  <a
                    href={section.button.href}
                    download
                    className="inline-flex items-center gap-2 rounded-full border border-hairline px-5 py-2.5 text-sm font-medium transition-colors hover:bg-foreground hover:text-background"
                  >
                    <i className={section.button.icon} aria-hidden />
                    {section.button.label}
                  </a>
                )}
              </div>
            ))}
          </div>
        </article>
      </main>

      <Footer />
    </div>
  );
}
