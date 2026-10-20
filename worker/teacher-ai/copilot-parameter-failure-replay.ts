// Verbatim reviewed tool response from the 2026-10-19 isolated GLM failure.
export const copilotParameterFailure = {
  "model": "glm-4.5-air",
  "responseSHA256": "0647ee8d7a133fb82f73dd415495b95666dd0ba118b0892aeb0288f5010d4783",
  "tool": {
    "name": "plan_missing_reschedule",
    "arguments": "{\"objectCode\":\"T2\",\"from\":\"2026-10-19\",\"to\":\"2026-10-27\",\"objectSelection\":\"bound\"}",
    "argumentsSHA256": "948620b5febf92214f38f89b6241d8cc8b29f15715dd958f38d24322a83a81ae",
    "omittedFieldCount": 0
  },
  "message": "把这份延到2026-10-27晚上八点",
  "context": {
    "kind": "missing",
    "objectCode": "T2",
    "dueAt": "2026-10-27T12:00:00.000Z"
  },
  "usage": {
    "completion_tokens": 105,
    "prompt_tokens": 1943,
    "prompt_tokens_details": {
      "cached_tokens": 1881
    },
    "total_tokens": 2048
  }
} as const;
