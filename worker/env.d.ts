interface Env extends Pick<RuntimeBindings, "DB" | "SUBMISSIONS"> {
  R2_BUCKET_NAME: string;
  FEEDBACK_EMAIL?: RuntimeBindings["FEEDBACK_EMAIL"];
  FEEDBACK_FROM?: string;
  FEEDBACK_TO?: string;
  FEEDBACK_AI_ENABLED?: string;
  FEEDBACK_QUEUE?: Queue<import("./feedback/triage").FeedbackTask>;
  GLM_API_KEY?: string;
  GLM_API_BASE_URL?: string;
  GLM_MODEL?: string;
  TEACHER_AI_OWNER_ID?: string;
  /** Local HTTP-fixture runner only; never configured in TEST/production. */
  TEACHER_AI_COPILOT_SYNTHETIC?: string;
  FEEDBACK_GITHUB_TOKEN?: string;
  FEEDBACK_GITHUB_REPOSITORY?: string;
  FEEDBACK_REVIEW_SECRET?: string;
  FEEDBACK_PUBLIC_ORIGIN?: string;
  R2_ACCOUNT_ID: string;
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
  AMAP_JS_API_KEY?: string;
  AMAP_JS_API_SECURITY_CODE?: string;
}
