"use client";
import { useEffect } from "react";

// Adds is-visible class to [data-animate] and [data-stagger] elements
// as they enter the viewport. Without JS, elements remain fully visible.
// Respects prefers-reduced-motion by not applying hidden state at all.
export function ScrollAnimator() {
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;

    // Set initial hidden state via class (not via CSS attr — avoids FOUC without JS)
    document.querySelectorAll("[data-animate]").forEach((el) =>
      el.classList.add("animate-ready"),
    );
    document.querySelectorAll("[data-stagger] > *").forEach((el) =>
      el.classList.add("stagger-ready"),
    );

    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (!e.isIntersecting) return;
          e.target.classList.add("is-visible");
          io.unobserve(e.target);
        });
      },
      { threshold: 0.08, rootMargin: "0px 0px -44px 0px" },
    );

    document
      .querySelectorAll("[data-animate], [data-stagger]")
      .forEach((el) => io.observe(el));

    return () => io.disconnect();
  }, []);

  return null;
}
