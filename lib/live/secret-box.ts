import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/* AES-256-GCM for secrets kept in the database. STREAM_KEY_ENCRYPTION_KEY is 32 random bytes in base64; changing it
   makes everything saved with the old one unreadable. */

const VERSION = "v1";

function encryptionKey(): Buffer | null {
  const key = Buffer.from(process.env.STREAM_KEY_ENCRYPTION_KEY?.trim() ?? "", "base64");
  return key.length === 32 ? key : null;
}

export function secretBoxReady() {
  return encryptionKey() !== null;
}

/** `purpose` is bound to the result, so a secret saved for one use cannot be opened as another. */
export function sealSecret(plain: string, purpose: string): string {
  const key = encryptionKey();
  if (!key) throw new Error("STREAM_KEY_ENCRYPTION_KEY is missing or is not 32 bytes of base64.");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(purpose));
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64"), cipher.getAuthTag().toString("base64"), body.toString("base64")].join(".");
}

export function openSecret(sealed: string, purpose: string): string {
  const key = encryptionKey();
  if (!key) throw new Error("STREAM_KEY_ENCRYPTION_KEY is missing or is not 32 bytes of base64.");
  const [version, iv, tag, body] = sealed.split(".");
  if (version !== VERSION || !iv || !tag || !body) throw new Error("Unknown sealed secret format.");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"), { authTagLength: 16 });
  decipher.setAAD(Buffer.from(purpose));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(body, "base64")), decipher.final()]).toString("utf8");
}
