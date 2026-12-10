-- Refresh-token columns used by the Shopify session adapter (nullable, so existing rows are fine).
ALTER TABLE "Session" ADD COLUMN "refreshToken" TEXT;
ALTER TABLE "Session" ADD COLUMN "refreshTokenExpires" DATETIME;
