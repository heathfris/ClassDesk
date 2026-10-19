import { BaseCheckpointSaver, WRITES_IDX_MAP, compareWritesSortKeys, writesSortKey } from "@langchain/langgraph-checkpoint";
import type { Checkpoint, CheckpointListOptions, CheckpointMetadata, CheckpointTuple, PendingWrite } from "@langchain/langgraph-checkpoint";
import type { RunnableConfig } from "@langchain/core/runnables";

type Stored = { thread_id: string; ns: string; id: string; parent_id: string | null; checkpoint_type: string; checkpoint_data: string; metadata_type: string; metadata_data: string };
const encode = (value: Uint8Array) => btoa(Array.from(value, (b) => String.fromCharCode(b)).join(""));
const decode = (value: string) => Uint8Array.from(atob(value), (s) => s.charCodeAt(0));
const configFor = (thread_id: string, checkpoint_ns: string, checkpoint_id: string): RunnableConfig => ({ configurable: { thread_id, checkpoint_ns, checkpoint_id } });

// D1 only: no filesystem SQLite driver, no process-local checkpoint cache.
export class D1Checkpointer extends BaseCheckpointSaver {
  constructor(private db: D1Database, private ownerId: string) { super(); }
  private async owned(thread: string) {
    if (!await this.db.prepare("SELECT id FROM teacher_ai_tasks WHERE id=? AND owner_id=?").bind(thread, this.ownerId).first()) throw new Error("checkpoint ownership denied");
  }
  private async unpack(row: Stored): Promise<CheckpointTuple> {
    const { results } = await this.db.prepare("SELECT * FROM teacher_ai_writes WHERE thread_id=? AND ns=? AND checkpoint_id=?")
      .bind(row.thread_id, row.ns, row.id).all<{ task_id: string; idx: number; task_path: string; channel: string; value_type: string; value_data: string }>();
    results.sort((a, b) => compareWritesSortKeys(writesSortKey(a.task_path, a.task_id, a.idx), writesSortKey(b.task_path, b.task_id, b.idx)));
    return {
      config: configFor(row.thread_id, row.ns, row.id),
      checkpoint: await this.serde.loadsTyped(row.checkpoint_type, decode(row.checkpoint_data)),
      metadata: await this.serde.loadsTyped(row.metadata_type, decode(row.metadata_data)),
      ...(row.parent_id ? { parentConfig: configFor(row.thread_id, row.ns, row.parent_id) } : {}),
      pendingWrites: await Promise.all(results.map(async (w) => [w.task_id, w.channel, await this.serde.loadsTyped(w.value_type, decode(w.value_data))])),
    };
  }
  async getTuple(config: RunnableConfig): Promise<CheckpointTuple | undefined> {
    const { thread_id, checkpoint_ns = "", checkpoint_id } = config.configurable ?? {};
    await this.owned(thread_id);
    const row = await this.db.prepare(`SELECT * FROM teacher_ai_checkpoints WHERE thread_id=? AND ns=?${checkpoint_id ? " AND id=?" : ""} ORDER BY id DESC LIMIT 1`)
      .bind(thread_id, checkpoint_ns, ...(checkpoint_id ? [checkpoint_id] : [])).first<Stored>();
    return row ? this.unpack(row) : undefined;
  }
  async *list(config: RunnableConfig, options?: CheckpointListOptions) {
    const { thread_id, checkpoint_ns = "" } = config.configurable ?? {};
    await this.owned(thread_id);
    const { results } = await this.db.prepare("SELECT * FROM teacher_ai_checkpoints WHERE thread_id=? AND ns=? ORDER BY id DESC").bind(thread_id, checkpoint_ns).all<Stored>();
    let count = 0;
    for (const row of results) {
      if (options?.before?.configurable?.checkpoint_id && row.id >= options.before.configurable.checkpoint_id) continue;
      const tuple = await this.unpack(row);
      if (options?.filter && !Object.entries(options.filter).every(([k, v]) => (tuple.metadata as Record<string, unknown>)?.[k] === v)) continue;
      if (count++ >= (options?.limit ?? Infinity)) break;
      yield tuple;
    }
  }
  async put(config: RunnableConfig, checkpoint: Checkpoint, metadata: CheckpointMetadata): Promise<RunnableConfig> {
    const { thread_id, checkpoint_ns = "", checkpoint_id } = config.configurable ?? {};
    await this.owned(thread_id);
    const [ct, cd] = await this.serde.dumpsTyped(checkpoint);
    const [mt, md] = await this.serde.dumpsTyped(metadata);
    await this.db.prepare("INSERT OR REPLACE INTO teacher_ai_checkpoints VALUES (?,?,?,?,?,?,?,?)")
      .bind(thread_id, checkpoint_ns, checkpoint.id, checkpoint_id ?? null, ct, encode(cd), mt, encode(md)).run();
    return configFor(thread_id, checkpoint_ns, checkpoint.id);
  }
  async putWrites(config: RunnableConfig, writes: PendingWrite[], taskId: string, taskPath = ""): Promise<void> {
    const { thread_id, checkpoint_ns = "", checkpoint_id } = config.configurable ?? {};
    await this.owned(thread_id);
    if (!writes.length) return;
    const statements = await Promise.all(writes.map(async ([channel, value], i) => {
      // Do not persist arbitrary provider exception text or hidden model content.
      const safe = channel === "__error__" ? { message: "model_or_graph_failed" } : value;
      const [type, data] = await this.serde.dumpsTyped(safe);
      const idx = WRITES_IDX_MAP[channel] ?? i;
      return this.db.prepare(`INSERT ${idx < 0 ? "OR REPLACE" : "OR IGNORE"} INTO teacher_ai_writes VALUES (?,?,?,?,?,?,?,?,?)`)
        .bind(thread_id, checkpoint_ns, checkpoint_id, taskId, idx, taskPath, channel, type, encode(data));
    }));
    await this.db.batch(statements);
  }
  async deleteThread(threadId: string) {
    await this.owned(threadId);
    await this.db.batch([
      this.db.prepare("DELETE FROM teacher_ai_writes WHERE thread_id=?").bind(threadId),
      this.db.prepare("DELETE FROM teacher_ai_checkpoints WHERE thread_id=?").bind(threadId),
    ]);
  }
}
