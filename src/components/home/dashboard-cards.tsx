"use client";

// Answer-biggest dashboard cards (legacy campus dashboard): laundry
// token, next meal, next bus. No full menu / next-three-buses section
// (removed). Refresh failures keep the old answer + Retry.
import { Bus, type LucideIcon, Shirt, UtensilsCrossed } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import {
  busCard,
  type HomeCardModel,
  laundryCard,
  mealCard,
  readMyToken,
  useBusSchedule,
  useHomeDashboardEnabled,
  useIstNow,
  useLaundryStatus,
  useMessMenu,
} from "@/lib/data";
import { cn } from "@/lib/utils";
import { refreshStateText, StateLine } from "./state-line";

function DashboardCard({
  model,
  icon: Icon,
  stateText,
  onRetry,
}: {
  model: HomeCardModel;
  icon: LucideIcon;
  stateText: string | null;
  onRetry?: () => void;
}) {
  return (
    <Link
      href={model.href}
      aria-label={`Open ${model.label}`}
      className={cn(
        "glass group flex min-w-0 flex-col p-5 transition-shadow duration-150 hover:shadow-depth-hover",
        model.urgent && "border-cobalt-alert/50",
      )}
    >
      <span className="flex items-center gap-2 text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
        <Icon className="size-4 text-cobalt-cta" aria-hidden />
        {model.label}
      </span>
      <strong
        suppressHydrationWarning
        className="mt-2 text-2xl leading-tight font-extrabold tracking-tight break-words sm:text-[28px]"
      >
        {model.answer}
      </strong>
      <span suppressHydrationWarning className="mt-1 line-clamp-2 text-sm font-medium text-cobalt-muted">
        {model.detail}
      </span>
      {model.urgent ? (
        <Badge variant="alert" className="mt-3 self-start">
          {model.urgent}
        </Badge>
      ) : null}
      <StateLine text={stateText} onRetry={onRetry} />
    </Link>
  );
}

export function DashboardCards() {
  const ist = useIstNow();
  const enabled = useHomeDashboardEnabled();
  const laundry = useLaundryStatus();
  const mess = useMessMenu();
  const bus = useBusSchedule();
  const [myToken, setMyToken] = useState<number | null>(null);

  useEffect(() => {
    setMyToken(readMyToken());
  }, []);

  // Admin can hide the whole dashboard (legacy home_dashboard_enabled).
  if (enabled.data === false) return null;

  const laundryModel = laundryCard(laundry.data?.readyThrough ?? null, myToken);
  const mealModel = mess.data ? mealCard(mess.data, ist) : null;
  const busModel = bus.data ? busCard(bus.data, ist) : null;

  return (
    <section aria-labelledby="dashboardTitle" className="w-full">
      <h2 id="dashboardTitle" className="sr-only">
        Today on campus
      </h2>
      <div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
        <DashboardCard
          model={
            laundry.isPending && !laundry.data
              ? { ...laundryModel, answer: "—", detail: "Checking the live counter…" }
              : laundryModel
          }
          icon={Shirt}
          stateText={refreshStateText(Boolean(laundry.data), laundry.isError)}
          onRetry={laundry.isError ? () => void laundry.refetch() : undefined}
        />
        {mealModel ? (
          <DashboardCard
            model={mealModel}
            icon={UtensilsCrossed}
            stateText={refreshStateText(true, mess.isError)}
            onRetry={mess.isError ? () => void mess.refetch() : undefined}
          />
        ) : null}
        {busModel ? (
          <DashboardCard
            model={busModel}
            icon={Bus}
            stateText={refreshStateText(true, bus.isError)}
            onRetry={bus.isError ? () => void bus.refetch() : undefined}
          />
        ) : null}
      </div>
    </section>
  );
}
