"use client";

import { actionHref, type Contact, type PhoneAction } from "@/lib/phone-actions";

export const isAndroid = () => typeof navigator !== "undefined" && /android/i.test(navigator.userAgent);

/** The phone's own contact list (Chrome on Android). */
export const canPickContacts = () =>
  typeof navigator !== "undefined" && "contacts" in navigator && typeof window !== "undefined" && "ContactsManager" in window;

interface ContactsManager {
  select(props: string[], opts?: { multiple?: boolean }): Promise<{ name?: string[]; tel?: string[] }[]>;
}

/** Let the user choose people from the phone's contacts. Must be called from a tap. */
export async function pickContacts(multiple: boolean): Promise<Contact[]> {
  const mgr = (navigator as unknown as { contacts: ContactsManager }).contacts;
  const picked = await mgr.select(["name", "tel"], { multiple });
  return picked
    .map((p) => ({ name: (p.name?.[0] ?? "").trim(), phone: (p.tel?.[0] ?? "").trim() }))
    .filter((c) => c.name && c.phone);
}

/**
 * Try to open a call screen or another app. Resolves true if the phone
 * switched away from this app (it worked), false if the browser blocked it,
 * which happens when there was no recent tap: then the user taps the button.
 */
export function openAction(a: PhoneAction): Promise<boolean> {
  const href = actionHref(a, isAndroid());
  if (!href) return Promise.resolve(false);
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("blur", onBlur);
      clearTimeout(timer);
      resolve(ok);
    };
    const onHide = () => document.hidden && finish(true);
    const onBlur = () => finish(true);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("blur", onBlur);
    const timer = setTimeout(() => finish(document.hidden), 1800);
    try {
      if (href.startsWith("https://")) window.open(href, "_blank", "noopener");
      else window.location.href = href;
    } catch {
      finish(false);
    }
  });
}
