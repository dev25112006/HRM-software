# Secure file storage configuration

People Pilot stores private uploaded file bytes in the PostgreSQL `StoredFile` table and encrypts them with AES-256-GCM. The API requires `FILE_STORAGE_ENCRYPTION_KEY` to be exactly 64 hexadecimal characters (32 bytes) before saving or reading a file.

For local development, create a key with `openssl rand -hex 32` and set it in the API environment (the repository root `.env` file is loaded by the development setup). Do not commit the generated key. Keep the same key when restarting the API or reusing the development database.

For production, set the key through the deployment secret manager and keep a protected backup. Every API instance that accesses the same database must use the same key. Rotating the key requires re-encrypting existing stored files before switching the setting; otherwise existing documents, profile photos, organization logos, and attendance evidence cannot be read. The current supported provider is encrypted PostgreSQL storage; no public URL or local disk fallback is used.

`DOCUMENT_MAX_FILE_SIZE_MB` controls the upload limit and defaults to 5 MB. Supported file types are PDF, JPEG, and PNG, subject to the endpoint's own accepted types.
