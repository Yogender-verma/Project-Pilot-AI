"use client";

import React from "react";
import Image from "next/image";
import { User as UserIcon } from "lucide-react";

function isSupportedImageSrc(src: string): boolean {
  if (src.startsWith("/") || src.startsWith("data:") || src.startsWith("blob:")) {
    return true;
  }
  try {
    const parsed = new URL(src);
    if (parsed.protocol !== "https:") return false;
    if (parsed.hostname === "avatars.githubusercontent.com") {
      return true;
    }
    if (parsed.hostname === "lh3.googleusercontent.com" && parsed.pathname.startsWith("/a/")) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export interface UserAvatarImageProps {
  src?: string | null;
  alt: string;
  size: number;
  className?: string;
  fallback?: React.ReactNode;
}

export function UserAvatarImage({
  src,
  alt,
  size,
  className = "w-full h-full object-cover",
  fallback,
}: UserAvatarImageProps) {
  const normalizedSrc = typeof src === "string" ? src.trim() : "";
  const [failedSrc, setFailedSrc] = React.useState<string | null>(null);

  if (!normalizedSrc || failedSrc === normalizedSrc || !isSupportedImageSrc(normalizedSrc)) {
    return <>{fallback ?? <UserIcon className="w-5 h-5 accent-text" aria-hidden="true" />}</>;
  }

  return (
    <Image
      src={normalizedSrc}
      alt={alt}
      width={size}
      height={size}
      className={className}
      unoptimized={normalizedSrc.startsWith("data:") || normalizedSrc.startsWith("blob:")}
      onError={() => setFailedSrc(normalizedSrc)}
    />
  );
}
