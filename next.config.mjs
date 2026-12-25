/** @type {import('next').NextConfig} */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
  { key: "X-DNS-Prefetch-Control", value: "on" },
  ...(process.env.NODE_ENV === "production"
    ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]
    : [])
];

const nextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // Embedded Postgres loads its WASM and extension archives from disk at run time.
  serverExternalPackages: ["@electric-sql/pglite", "@electric-sql/pglite-postgis"],
  outputFileTracingIncludes: {
    "/api/spatial/*": ["./supabase/migrations/202612230001_spatial_graph.sql", "./node_modules/@electric-sql/pglite/dist/**", "./node_modules/@electric-sql/pglite-postgis/dist/**"]
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders
      }
    ];
  }
};

export default nextConfig;
