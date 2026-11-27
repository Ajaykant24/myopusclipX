"use client";

import { AppShell } from "@/components/app/app-shell";

export default function ReclipperPage() {
  return (
    <AppShell>
      <div className="h-[calc(100dvh-3.5rem)] w-full md:h-dvh">
        <iframe
          src="/reclipper-app/tool"
          title="Reclipper"
          className="h-full w-full border-0 bg-background"
          allow="clipboard-read; clipboard-write"
        />
      </div>
    </AppShell>
  );
}
