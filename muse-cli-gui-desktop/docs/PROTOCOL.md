# The Muse provider wire format

What Muse Code actually sends when it talks to a model provider, captured from
this machine on 2026-12-05 against a local logging server. Nothing here is
inferred from Meta's documentation: every field below appeared in a real
request or was accepted by the real binary.

This is the contract the loopback adapter in
`packages/server/src/providerAdapter.ts` implements.

## How it was captured

Muse accepts `--base-url`, so pointing it at a local server reveals the exact
traffic:

```bash
node .tmp-probe/probe3.mjs 8880 full          # a server that answers in Muse's shape
muse exec --provider meta \
  --base-url http://127.0.0.1:8880 \
  --model muse-spark-1.3 \
  --json "reply with exactly OK"
```

The run finished with `run_terminal.completed`, `"text": "OK"`, and the
provider facet reported:

```json
{"provider":"meta","response_id":"resp_probe_1",
 "stream":{"wire_events_seen":9,"last_wire_event_type":"response.completed","eof":false,
           "time_to_first_token_ms":26,"request_wire_bytes":161126}}
```

So the provider is an **OpenAI Responses API** client, not a private dialect.
`provider_id` stays `meta` for any `--base-url` target.

## Requests

### `GET /muse-code/models`

Sent once at session start with the same bearer token as the model call.
`x-client-id: tbh:exec` on a headless run. It is best-effort: a non-JSON body
did not stop the run, and Muse fell back to the configured `model`.

### `POST /responses`

Headers that matter (`accept: text/event-stream`, `content-type: application/json`):

```
authorization: Bearer <token>
x-client-id: tbh:exec
x-tbh-contributor-mode: 1
x-tbh-session-id / x-meta-ai-gateway-session-id / x-tbh-thread-id / x-tbh-root-session-id
x-tbh-agent-role: main
traceparent: 00-<trace>-<span>-01
accept: text/event-stream
```

Body, top-level keys in the order Muse wrote them:

| Key | Shape | Notes |
| --- | --- | --- |
| `model` | `"muse-spark-1.3-contributor"` | Contributor mode appends `-contributor`; the app asks `--model muse-spark-1.3`. |
| `input` | array of items | See below. |
| `instructions` | string | Muse's whole system prompt, ~130 KB in the captured run. |
| `max_output_tokens` | `128000` | |
| `store` | `false` | |
| `tools` | array | One `namespace` group, see below. |
| `reasoning` | `{effort, summary}` | `{"effort":"max","summary":"auto"}` in the capture. |
| `include` | `["reasoning.encrypted_content"]` | |
| `prompt_cache_key` | string | |
| `stream` | `true` | |

`input` items in the capture:

```json
{"type":"message","role":"developer","content":"<system-reminder …>"}
{"type":"message","role":"user","content":"reply with exactly OK"}
```

`content` may be a string or an array of typed parts; tool results arrive as
`function_call_output` and prior tool calls as `function_call` (the adapter
handles all four).

`tools` is namespaced, not a flat function list:

```json
[{"type":"namespace","name":"muse","description":"Muse Code tool set.",
  "tools":[{"type":"function","name":"workflow","description":"…","parameters":{…}}]}]
```

## Responses

Server-Sent Events. Each frame is `event: <type>` followed by
`data: {…}`. The nine events below are exactly what Muse accepted; any subset
that ends in `response.completed` also terminates cleanly, but the full
sequence is what a real stream looks like.

```text
event: response.created
data: {"type":"response.created","sequence_number":0,"response":{…}}

event: response.in_progress
event: response.output_item.added      ← the assistant message, status in_progress
event: response.content_part.added     ← {type:"output_text", text:""}
event: response.output_text.delta      ← {item_id, output_index, content_index, delta, logprobs}
event: response.output_text.done       ← {…, text}
event: response.content_part.done
event: response.output_item.done       ← message, status completed, content[].text
event: response.completed             ← response.output[] + usage
```

### The `response` object must be complete

The first attempt failed with `error_kind: "decode"` — a 200 SSE stream Muse
read and then rejected. Muse deserializes strictly, so a trimmed
`response.created` is refused. The object the adapter sends carries every
field of the real thing:

```json
{"id":"resp_adapter","object":"response","created_at":1796466764,
 "status":"in_progress","background":false,"error":null,"incomplete_details":null,
 "instructions":null,"max_output_tokens":null,"max_tool_calls":null,"model":"…",
 "output":[],"parallel_tool_calls":true,"previous_response_id":null,
 "prompt_cache_key":null,"reasoning":{"effort":null,"summary":null},
 "safety_identifier":null,"service_tier":"default","store":false,"temperature":1,
 "text":{"format":{"type":"text"}},"tool_choice":"auto","tools":[],
 "top_logprobs":0,"top_p":1,"truncation":"disabled","usage":null,"user":null,"metadata":{}}
```

A completed message item:

```json
{"id":"msg_…","type":"message","status":"completed","role":"assistant",
 "content":[{"type":"output_text","text":"OK","annotations":[],"logprobs":[]}]}
```

Usage, as Muse reports it back (`run.usage` → `models[].input_tokens`):

```json
{"input_tokens":12,"input_tokens_details":{"cached_tokens":0},
 "output_tokens":1,"output_tokens_details":{"reasoning_tokens":0},"total_tokens":13}
```

### Failure modes Muse distinguishes

| `error_kind` | Meaning |
| --- | --- |
| `non_sse_response_body` | 200 with no event frames — Muse then retries, up to 10 attempts with backoff. |
| `decode` | Frames arrived, the JSON did not match the schema (usually a missing field). |
| `stream_succeeded` | The run completed; `last_wire_event_type` names the last frame. |

## Translation to Chat Completions

`/v1/chat/completions` is what routers speak. The adapter maps:

| Responses | Chat Completions |
| --- | --- |
| `instructions` | one leading `system` message |
| `input[].role=developer` | `system` |
| `input[].role=user/assistant` | `user` / `assistant`, content flattened to text |
| `input[] type=function_call` | `assistant` message with `tool_calls[]` |
| `input[] type=function_call_output` | `role: "tool"` with `tool_call_id` |
| `tools[] type=namespace` | one `function` tool per inner tool, named `<namespace>.<tool>` |
| `max_output_tokens` | `max_tokens`, capped at 8192 for local models |
| `reasoning`, `include`, `prompt_cache_key`, `store` | dropped (no Chat Completions equivalent) |

Coming back:

| Chat Completions | Responses |
| --- | --- |
| `delta.content` | `response.output_text.delta` |
| `delta.tool_calls[].function.arguments` | `response.function_call_arguments.delta` |
| a finished tool call | `output_item.done` with `type: "function_call"`, `call_id`, `name`, `arguments` |
| `usage` | the `usage` object on `response.completed` |
| a non-streaming JSON body | one whole delta, then the same closing events |

The model id is rewritten on the way out: a known router model passes
through; a Meta id (or its `-contributor` variant) resolves to the router's
first listed model.

## Limits

- Local models are weak at agentic tool use. The picker says so, and a router
  column only appears once the endpoint has answered with a model list.
- Streaming `reasoning` is not translated; models that emit a separate
  reasoning channel show only their final text.
- Muse retries a failed stream 10 times with backoff, so a broken router looks
  like a long pause before the error surfaces.
