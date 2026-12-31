import Image from "next/image";
import Link from "next/link";

import { SITE } from "@/lib/config/site";
import { cn } from "@/lib/utils";

/**
 * Logo + wordmark. Both logo variants render; CSS swaps by theme
 * (.logo-dark / .logo-light in globals.css) so there is no flash or
 * hydration mismatch. Logo artwork itself is unchanged.
 */
export function Brand({ className, showName = true }: { className?: string; showName?: boolean }) {
  return (
    <Link
      href="/"
      aria-label={`${SITE.name} home`}
      className={cn(
        "inline-flex shrink-0 items-center gap-2.5 rounded-full outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-cta",
        className,
      )}
    >
      <Image
        src={SITE.logoDark}
        alt=""
        width={38}
        height={38}
        priority
        className="logo-dark size-[38px] rounded-[22%] max-[700px]:size-[34px]"
      />
      <Image
        src={SITE.logoLight}
        alt=""
        width={38}
        height={38}
        priority
        className="logo-light size-[38px] rounded-[22%] max-[700px]:size-[34px]"
      />
      {showName && (
        <span className="text-[17px] font-extrabold tracking-tight text-cobalt-text">{SITE.name}</span>
      )}
    </Link>
  );
}
