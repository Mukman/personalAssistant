"use client";

import { useEffect } from "react";

/** Registers the service worker that makes the app installable and work offline. */
export function RegisterSW() {
  useEffect(() => {
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js").catch((err) => console.error("SW registration failed", err));
    }
  }, []);
  return null;
}
