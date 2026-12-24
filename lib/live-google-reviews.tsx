"use client";

import { useEffect, useState } from "react";
import type React from "react";

export type LiveReview = { name: string; date: string; stars: number; text: string; initial: string };
type Stats = { rating: number; total: number; reviews: LiveReview[] };

// One request per page load, shared by every component that shows the figures
// (homepage stats, reviews badge, footer).
let inflight: Promise<Stats | null> | null = null;

function loadStats(): Promise<Stats | null> {
  inflight ??= fetch("/api/google-reviews")
    .then((r) => (r.ok ? r.json() : null))
    .then((d) =>
      d &&
      d.available &&
      typeof d.rating === "number" &&
      typeof d.total === "number"
        ? { rating: d.rating, total: d.total, reviews: Array.isArray(d.reviews) ? d.reviews : [] }
        : null,
    )
    .catch(() => null);
  return inflight;
}

/** Live Google review cards from the Worker, starting from any fetched at build time. */
export function useGoogleReviews(initial: LiveReview[]) {
  const [reviews, setReviews] = useState(initial);
  useEffect(() => {
    let live = true;
    loadStats().then((s) => {
      if (live && s && s.reviews.length) setReviews(s.reviews);
    });
    return () => {
      live = false;
    };
  }, []);
  return reviews;
}

/** Live Google rating/count from the Worker, starting from the build-time figures. */
export function useGoogleStats(initial: { rating: string; total: number } | null) {
  const [stats, setStats] = useState<{ rating: string; total: number } | null>(
    initial,
  );
  useEffect(() => {
    let live = true;
    loadStats().then((s) => {
      if (live && s) setStats({ rating: s.rating.toFixed(1), total: s.total });
    });
    return () => {
      live = false;
    };
  }, []);
  return stats;
}

// No made-up fallback: the figures appear only once Google has answered (at build time or live).
const BUILD_RATING = process.env.NEXT_PUBLIC_GOOGLE_RATING;
const BUILD_TOTAL = Number(process.env.NEXT_PUBLIC_GOOGLE_REVIEW_COUNT);
const BUILD_STATS = BUILD_RATING && BUILD_TOTAL > 0 ? { rating: BUILD_RATING, total: BUILD_TOTAL } : null;

type Stats2 = { rating: string; total: number };

// Plain strings, selected by name: a server component cannot hand a function to this client one.
const VARIANTS = {
  stars: (s: Stats2) => `${s.rating}★`,
  count: (s: Stats2) => `${s.total}`,
  sentence: (s: Stats2) => `${s.rating} stars, ${s.total} reviews`,
  badge: (s: Stats2) => `${s.rating} · ${s.total} reviews`,
  footer: (s: Stats2) => `${s.rating} ★ from ${s.total} Google reviews`,
} as const;

export type GoogleStatVariant = keyof typeof VARIANTS;

type Initial = { rating: string; total: number } | null;

/** Shows the Google figures in the given form, or nothing while no real figures are known. */
export function LiveGoogleStats({ variant, initial = BUILD_STATS }: { variant: GoogleStatVariant; initial?: Initial }) {
  const stats = useGoogleStats(initial);
  return stats ? <>{VARIANTS[variant](stats)}</> : null;
}

/** Renders its children only once real Google figures are known, so no empty "Google rating" box shows. */
export function WhenGoogleStats({ initial = BUILD_STATS, children }: { initial?: Initial; children: React.ReactNode }) {
  return useGoogleStats(initial) ? <>{children}</> : null;
}
