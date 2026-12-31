"use client";

import Image from "next/image";
import Link from "next/link";
import { ROUTES } from "@/lib/config/routes";

import { SITE } from "@/lib/config/site";
import { useSiteIdentity } from "@/lib/data/site-identity";
import { cn } from "@/lib/utils";

/**
 * Theme-swapped logo mark. Both variants render; CSS swaps by theme
 * (.logo-dark / .logo-light in globals.css) so there is no flash or
 * hydration mismatch. Logo artwork itself is unchanged.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <>
      <Image
        src={SITE.logoDark}
        alt=""
        width={38}
        height={38}
        priority
        className={cn(
          "logo-dark size-[var(--dimension-control-lg)] shrink-0 rounded-[var(--radius-logo)] max700:size-[var(--dimension-control-sm)]",
          className,
        )}
      />
      <Image
        src={SITE.logoLight}
        alt=""
        width={38}
        height={38}
        priority
        className={cn(
          "logo-light size-[var(--dimension-control-lg)] shrink-0 rounded-[var(--radius-logo)] max700:size-[var(--dimension-control-sm)]",
          className,
        )}
      />
    </>
  );
}

/** Logo + wordmark link home (desktop top bar). */
export function Brand({
  className,
  showName = true,
  boxed = false,
}: {
  className?: string;
  showName?: boolean;
  boxed?: boolean;
}) {
  const identity = useSiteIdentity();
  return (
    <Link
      href={ROUTES.home}
      aria-label={`${identity.name} home`}
      className={cn("inline-flex shrink-0 items-center gap-2.5 rounded-full", className)}
    >
      {boxed ? (
        <span className="grid size-[var(--logo-box)] shrink-0 place-items-center rounded-[var(--radius-logo)] border border-border bg-[var(--glass-fill)] glass-blur">
          <BrandMark />
        </span>
      ) : (
        <BrandMark />
      )}
      {showName && (
        <span className="text-[length:var(--type-card)] font-extrabold tracking-tight text-cobalt-text">
          {identity.name}
        </span>
      )}
    </Link>
  );
}
