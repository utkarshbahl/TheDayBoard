"use client";

import Image from "next/image";
import Link from "next/link";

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
        className={cn("logo-dark size-[38px] shrink-0 rounded-[22%] max-[700px]:size-[34px]", className)}
      />
      <Image
        src={SITE.logoLight}
        alt=""
        width={38}
        height={38}
        priority
        className={cn("logo-light size-[38px] shrink-0 rounded-[22%] max-[700px]:size-[34px]", className)}
      />
    </>
  );
}

/** Logo + wordmark link home (desktop top bar). */
export function Brand({ className, showName = true }: { className?: string; showName?: boolean }) {
  const identity = useSiteIdentity();
  return (
    <Link
      href="/"
      aria-label={`${identity.name} home`}
      className={cn("inline-flex shrink-0 items-center gap-2.5 rounded-full", className)}
    >
      <BrandMark />
      {showName && (
        <span className="text-[1.0625rem] font-extrabold tracking-tight text-cobalt-text">{identity.name}</span>
      )}
    </Link>
  );
}
