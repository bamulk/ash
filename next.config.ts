import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Going back to a page reuses it for up to a minute. The app's own
    // saves call revalidatePath, which clears it.
    // Do not add loading.tsx files while on Next 16.2: together with
    // reused or prefetched pages they leave saves stuck on "Saving…"
    // (fixed by 16.5.3).
    staleTimes: { dynamic: 60, static: 180 },
  },
};

export default nextConfig;
