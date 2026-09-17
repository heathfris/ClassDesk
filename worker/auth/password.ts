const ALGORITHM = "pbkdf2_sha256";
const ITERATIONS = 100_000;
const SALT_BYTES = 16;
const HASH_BYTES = 32;

const encoder = new TextEncoder();

function toBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function fromBase64(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    return null;
  }

  try {
    return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

async function derive(
  password: string,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    key,
    HASH_BYTES * 8,
  );

  return new Uint8Array(bits);
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) {
    return false;
  }

  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left[index] ^ right[index];
  }
  return difference === 0;
}

async function encodePassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await derive(password, salt, ITERATIONS);
  return `${ALGORITHM}$${ITERATIONS}$${toBase64(salt)}$${toBase64(hash)}`;
}

export async function hashPassword(password: string): Promise<string> {
  if (password.length < 8) throw new Error("密码至少需要 8 个字符");
  return encodePassword(password);
}

export async function hashInitialPassword(password: string): Promise<string> {
  if (!/^\d{4}$/.test(password)) throw new Error("初始密码必须是学号后四位");
  return encodePassword(password);
}

export async function verifyPassword(
  password: string,
  encoded: string,
): Promise<boolean> {
  const [algorithm, iterationsText, saltText, hashText, extra] =
    encoded.split("$");
  const iterations = Number(iterationsText);
  const salt = fromBase64(saltText ?? "");
  const expected = fromBase64(hashText ?? "");

  if (
    extra !== undefined ||
    algorithm !== ALGORITHM ||
    iterations !== ITERATIONS ||
    salt?.length !== SALT_BYTES ||
    expected?.length !== HASH_BYTES
  ) {
    return false;
  }

  const actual = await derive(password, salt, iterations);
  return equalBytes(actual, expected);
}
