import type { MetadataRoute } from "next";

/** Lets phones add the site to the home screen, opening on today's proof. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Followthrough",
    short_name: "Followthrough",
    start_url: "/today",
    scope: "/",
    display: "standalone",
    lang: "en-AU",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
