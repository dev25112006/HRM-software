const { PrismaClient } = require("@prisma/client");
const { bootstrapPlatformAdmin } = require("../dist/staging/bootstrap-platform-admin");

(async () => {
  const prisma = new PrismaClient();
  try {
    const email = await bootstrapPlatformAdmin(prisma, process.env);
    console.log("BOOTSTRAP SUCCESS:", email);
  } catch (error) {
    console.error("BOOTSTRAP FAILED:", error?.name || "UnknownError", error?.message || "");
    process.exitCode = 1;
  } finally {
    delete process.env.STAGING_ADMIN_PASSWORD;
    delete process.env.STAGING_ADMIN_BOOTSTRAP_SECRET;
    delete process.env.STAGING_ADMIN_BOOTSTRAP_SECRET_SHA256;
    await prisma.$disconnect();
  }
})();
