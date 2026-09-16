type AccountRole = "owner" | "teacher" | "student";

interface QueryResult<T> {
  data: T | null;
  error: unknown;
}

interface AccountQuery<T> {
  select(columns: string): AccountQuery<T>;
  update(values: Record<string, unknown>): AccountQuery<T>;
  eq(column: string, value: unknown): AccountQuery<T>;
  is(column: string, value: null | boolean): AccountQuery<T>;
  gt(column: string, value: unknown): AccountQuery<T>;
  maybeSingle(): Promise<QueryResult<T>>;
  then<TResult1 = QueryResult<T>, TResult2 = never>(
    onfulfilled?: ((value: QueryResult<T>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2>;
}

export interface CloudBaseDatabase {
  from(table: string): AccountQuery<unknown>;
  rpc<T = unknown>(name: string, parameters: Record<string, unknown>): Promise<QueryResult<T>>;
}

interface LoginAccountRow {
  id: string;
  role: AccountRole;
  identifier: string;
  display_name: string;
  password_hash: string;
  students: Array<{
    group_number: number | null;
    is_group_leader: boolean | null;
  }>;
}

interface SessionRow {
  id: string;
  accounts: LoginAccountRow | LoginAccountRow[];
}

export interface LoginAccount {
  id: string;
  role: AccountRole;
  identifier: string;
  displayName: string;
  passwordHash: string;
  groupNumber?: number;
  isGroupLeader?: boolean;
}

export async function findLoginAccount(
  db: Pick<CloudBaseDatabase, "from">,
  identifier: string,
): Promise<LoginAccount | null> {
  const { data, error } = await db
    .from("accounts")
    .select("id,role,identifier,display_name,password_hash,students(group_number,is_group_leader)")
    .eq("identifier", identifier.trim().toLowerCase())
    .eq("is_active", true)
    .maybeSingle() as QueryResult<LoginAccountRow>;

  if (error) throw error;
  if (!data) return null;

  return toAccount(data);
}

function toAccount(data: LoginAccountRow): LoginAccount {
  const student = data.students?.[0];
  return {
    id: data.id,
    role: data.role,
    identifier: data.identifier,
    displayName: data.display_name,
    passwordHash: data.password_hash,
    ...(data.role === "student" ? {
      groupNumber: student?.group_number ?? undefined,
      isGroupLeader: student?.is_group_leader ?? false,
    } : {}),
  };
}

export async function findCurrentAccount(
  db: Pick<CloudBaseDatabase, "from">,
  tokenHash: string,
  now: string,
  expiresAt: string,
): Promise<LoginAccount | null> {
  const { data, error } = await db
    .from("sessions")
    .select("id,accounts!inner(id,role,identifier,display_name,password_hash,is_active,students(group_number,is_group_leader))")
    .eq("token_hash", tokenHash)
    .is("revoked_at", null)
    .gt("expires_at", now)
    .eq("accounts.is_active", true)
    .maybeSingle() as QueryResult<SessionRow>;

  if (error) throw error;
  if (!data) return null;

  const renewed = await db
    .from("sessions")
    .update({ last_seen_at: now, expires_at: expiresAt })
    .eq("id", data.id);
  if (renewed.error) throw renewed.error;

  const account = Array.isArray(data.accounts) ? data.accounts[0] : data.accounts;
  return account ? toAccount(account) : null;
}
