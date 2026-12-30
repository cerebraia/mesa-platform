import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  // exceljs and its dependency unzipper contain a dynamic require('@aws-sdk/client-s3')
  // inside an s3_v3 function that is never called at runtime.  Webpack resolves all
  // require() calls at build time, so it fails when the package is absent.
  // Marking these as server-external packages tells Next.js to skip bundling them and
  // import them as Node.js modules at runtime instead.  They are only used in Server
  // Actions ("use server"), never in Client Components, so this is safe.
  serverExternalPackages: ["exceljs", "unzipper"],
};

export default config;
