declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;
    // Set from .env.irb-server on a self-hosted server; see lib/researcher-auth.ts.
    IRB_PASSWORD_HASH?: string;
    IRB_SESSION_SECRET?: string;
  }
}
