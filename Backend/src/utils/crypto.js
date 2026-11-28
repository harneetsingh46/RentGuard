import crypto from "crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12; // 12 bytes recommended for AES-GCM

/**
 * Validate and retrieve the 32-byte encryption key.
 */
export const getEncryptionKey = () => {
  const rawKey = process.env.BANK_ENCRYPTION_KEY?.trim();

  if (!rawKey) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "FATAL: BANK_ENCRYPTION_KEY environment variable is missing in production.",
      );
    }
    throw new Error(
      "BANK_ENCRYPTION_KEY environment variable is not configured.",
    );
  }

  // 64-char hex string = 32 bytes
  if (/^[0-9a-fA-F]{64}$/.test(rawKey)) {
    return Buffer.from(rawKey, "hex");
  }

  // Base64 string of 32 bytes
  const base64Buf = Buffer.from(rawKey, "base64");
  if (base64Buf.length === 32) {
    return base64Buf;
  }

  // Raw UTF-8 string of 32 bytes
  const utf8Buf = Buffer.from(rawKey, "utf8");
  if (utf8Buf.length === 32) {
    return utf8Buf;
  }

  throw new Error(
    "BANK_ENCRYPTION_KEY must be exactly 32 bytes (64 hex characters or 32-byte base64 string).",
  );
};

// Fail fast at startup if missing in production
if (process.env.NODE_ENV === "production" && !process.env.BANK_ENCRYPTION_KEY?.trim()) {
  console.error(
    "FATAL: BANK_ENCRYPTION_KEY environment variable is required in production.",
  );
  process.exit(1);
}

/**
 * Encrypt plain text using AES-256-GCM.
 * Returns iv + authTag + ciphertext serialized in one string: "iv:authTag:ciphertext" (hex encoded).
 */
export const encrypt = (text) => {
  if (typeof text !== "string" || !text) {
    throw new Error("Text to encrypt must be a non-empty string.");
  }

  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  const ciphertext = Buffer.concat([
    cipher.update(text, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return `${iv.toString("hex")}:${authTag.toString("hex")}:${ciphertext.toString("hex")}`;
};

/**
 * Decrypt payload formatted as "iv:authTag:ciphertext" using AES-256-GCM.
 */
export const decrypt = (payload) => {
  if (typeof payload !== "string" || !payload) {
    throw new Error("Payload to decrypt must be a non-empty string.");
  }

  const parts = payload.split(":");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted payload format.");
  }

  const [ivHex, authTagHex, ciphertextHex] = parts;
  const key = getEncryptionKey();

  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");
  const ciphertext = Buffer.from(ciphertextHex, "hex");

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);

  return decrypted.toString("utf8");
};
