"use client";

import Link from "next/link";
import { useState, type ComponentProps } from "react";

type SidebarLinkProps = Omit<ComponentProps<typeof Link>, "href" | "prefetch" | "onMouseEnter" | "onFocus"> & {
  href: string;
  prefetch?: "intent" | false;
};

export function SidebarLink({ href, prefetch, ...props }: SidebarLinkProps) {
  const [requested, setRequested] = useState<string>();
  const pending = prefetch === "intent" && requested !== href;
  const request = pending ? () => setRequested(href) : undefined;
  return (
    <Link
      {...props}
      href={href}
      prefetch={pending || prefetch === false ? false : undefined}
      onMouseEnter={request}
      onFocus={request}
    />
  );
}
