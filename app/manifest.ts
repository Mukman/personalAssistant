import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  const name = process.env.ASSISTANT_NAME?.trim() || "Assistant";
  return {
    name: `${name} - Personal AI Assistant`,
    short_name: name,
    description: "Your free personal AI assistant",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#111318",
    theme_color: "#4f46e5",
    // Long-press the app icon (Android) for a "Talk" shortcut straight to hands-free mode.
    shortcuts: [
      {
        name: `Talk to ${name}`,
        short_name: "Talk",
        description: "Start a hands-free voice conversation",
        url: "/?talk=1",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
    ],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
