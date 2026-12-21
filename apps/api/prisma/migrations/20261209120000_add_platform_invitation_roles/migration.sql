-- Add the platform role entries exposed by the Platform Admin Invitations form.
-- Keep these separate from organization-scoped tenant roles with the same keys.
INSERT INTO "Role" ("id", "name", "key", "scope", "organizationId", "description", "isSystem", "createdAt", "updatedAt")
VALUES
  ('c5ca931b-8ff8-44d0-a3d2-99f2fc03220a', 'Organization Admin', 'org_admin', 'PLATFORM', NULL, 'Platform invitation role: Organization Admin', TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1ed428c-2ca4-4bef-84df-935f648093fd', 'HR', 'hr', 'PLATFORM', NULL, 'Platform invitation role: HR', TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT DO NOTHING;
