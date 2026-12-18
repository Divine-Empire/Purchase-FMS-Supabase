"use client";

// Botivate brand gradient (indigo to cyan), as on botivate.in — exact copy of LTO's Footer.
const BOTIVATE_GRADIENT = "linear-gradient(90deg, #4f46e5 0%, #2563eb 45%, #06b6d4 100%)";

export default function Footer() {
  return (
    <footer
      className="flex h-8 shrink-0 items-center justify-center gap-1.5 border-t border-sidebar-border bg-sidebar text-xs font-semibold text-foreground/70"
      style={{ fontFamily: "var(--font-inter)" }}
    >
      <span>Powered by</span>
      <a
        href="https://www.botivate.in"
        target="_blank"
        rel="noopener noreferrer"
        className="text-sm font-bold tracking-tight text-transparent underline-offset-4 hover:underline"
        style={{ backgroundImage: BOTIVATE_GRADIENT, WebkitBackgroundClip: "text", backgroundClip: "text" }}
      >
        Botivate
      </a>
    </footer>
  );
}
