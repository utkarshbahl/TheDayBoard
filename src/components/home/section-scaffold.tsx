// Minimal scaffold for sections not yet migrated: real title from
// the registry, honest "next migration group" card, link home.
// No fake features.
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { SECTIONS } from "@/lib/config/site";

export function SectionScaffold({ path }: { path: string }) {
  const section = SECTIONS.find((item) => item.path === path);
  const title = section?.title ?? "TheDayBoard";
  const Icon = section?.icon;
  return (
    <section className="wrap flex flex-col gap-5 py-6 sm:py-8">
      <header>
        <h1 className="flex items-center gap-3 text-[clamp(25.4px,3.95vw,39.5px)] leading-[1.03] font-extrabold tracking-[-0.045em] max-[700px]:text-[clamp(22.6px,7.14vw,30.1px)]">
          {Icon ? <Icon className="size-8 text-cobalt-cta" aria-hidden /> : null}
          {title}
        </h1>
        {section?.about ? (
          <p className="mt-2 max-w-2xl text-[0.9375rem] font-medium text-cobalt-muted">{section.about}</p>
        ) : null}
      </header>
      <Card className="glass">
        <CardContent className="flex flex-col items-start gap-4 p-6">
          <p className="text-[0.9375rem] font-medium text-cobalt-muted">
            This section arrives in the next migration group. Nothing here yet — the live version keeps
            working until it moves over.
          </p>
          <Button asChild>
            <Link href="/">Back to home</Link>
          </Button>
        </CardContent>
      </Card>
    </section>
  );
}
