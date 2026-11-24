import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Hide the Next.js dev-tools indicator badge (bottom-left corner).
  devIndicators: false,
  experimental: {
    // Style image uploads travel through a Server Action as multipart form
    // data. The default 1 MB limit is too small for a 5 MB image.
    serverActions: {
      bodySizeLimit: "6mb",
    },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
