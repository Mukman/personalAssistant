/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Short, easy link for voice launch (Google Assistant routines, home-screen shortcuts):
  // /talk opens the app and starts a hands-free conversation straight away.
  async redirects() {
    return [{ source: "/talk", destination: "/?talk=1", permanent: false }];
  },
  async headers() {
    return [
      {
        // The service worker must never be cached, so updates reach users.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;
