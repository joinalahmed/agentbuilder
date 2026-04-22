"""
utils.py
========
All reusable building blocks for the generic agent engine.
Zero domain-specific knowledge — this file knows nothing about RCM,
healthcare, or any other business domain.

Sections:
    1.  State & merge reducer
    2.  Template helpers       (deep_get, resolve, resolve_inputs)
    3.  Node handlers          (one class per node category)
    4.  Node registry          (NodeRegistry — maps prefix → handler)
    5.  LLM client             (call_bedrock, parse_llm_json)
    6.  Mock tool library      (MockTools — generic, domain-free)
    7.  Mock LLM patcher       (patch_mock_llm)
    8.  Pretty printer         (print_summary)

Domain-specific mock data belongs in the flow JSON, not here.
See the "mock_response" and "mock_decision" config fields.
"""

import json
import re
import time
import uuid
from typing import Annotated, Any, Callable

from config import settings, get_boto3_client


# ══════════════════════════════════════════════════════════════════
# 1.  STATE
# ══════════════════════════════════════════════════════════════════

def _merge(a: dict, b: dict) -> dict:
    """
    Deep-merge reducer called by LangGraph after every node.
    Merges b into a — nested dicts are merged recursively,
    all other types overwrite.
    """
    if not a:
        return dict(b)
    out = dict(a)
    for k, v in b.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _merge(out[k], v)
        else:
            out[k] = v
    return out


# Annotated[dict, _merge] = fully dynamic state.
# No TypedDict, no hardcoded node keys.
# Works for any flow JSON regardless of node ids or domain.
AgentState = Annotated[dict, _merge]


# ══════════════════════════════════════════════════════════════════
# 2.  TEMPLATE HELPERS
# ══════════════════════════════════════════════════════════════════

def deep_get(obj: Any, path: str) -> Any:
    """
    Traverse a dot-separated path through nested dicts.
    Returns None if any segment is missing — never raises.

    Example:
        deep_get(state, "n3_ehr.output.member_id")
        → state["n3_ehr"]["output"]["member_id"]
    """
    cur = obj
    for part in path.split("."):
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        else:
            return None
    return cur


def resolve(template: Any, state: dict) -> Any:
    """
    Recursively resolve {{state.x.y.z}} expressions against current state.

    Single bare token  → returns the native Python value (list, dict, etc.)
    Embedded/multiple  → interpolates as a string
    Lists and dicts    → resolved element-by-element

    Examples:
        resolve("{{state.n2.output.codes}}", state)  → ["99213", "93000"]
        resolve("Claim {{state.input.id}}", state)   → "Claim CLM_001"
        resolve(42, state)                           → 42  (passthrough)
    """
    if isinstance(template, str):
        tokens = re.findall(r"\{\{state\.([^}]+)\}\}", template)
        if not tokens:
            return template
        if len(tokens) == 1 and template.strip() == f"{{{{state.{tokens[0]}}}}}":
            return deep_get(state, tokens[0])
        def _sub(m):
            v = deep_get(state, m.group(1))
            return str(v) if v is not None else ""
        return re.sub(r"\{\{state\.([^}]+)\}\}", _sub, template)
    elif isinstance(template, dict):
        return {k: resolve(v, state) for k, v in template.items()}
    elif isinstance(template, list):
        return [resolve(v, state) for v in template]
    return template


def resolve_inputs(input_map: dict, state: dict) -> dict:
    """Resolve every value in an input_map dict against the current state."""
    return {k: resolve(v, state) for k, v in input_map.items()}


# ══════════════════════════════════════════════════════════════════
# 3.  NODE HANDLERS
#
#  One class per node category. Each implements:
#      handle(node, state, prompt_templates) → delta dict
#
#  The delta dict is {node_id: {output: ...}} and is merged into
#  AgentState by LangGraph after the node returns.
#
#  Domain-specific data never lives here. If a node needs specific
#  mock data for testing, it reads it from:
#      node["config"]["mock_response"]   — for data nodes
#      node["config"]["mock_decision"]   — for human_in_loop nodes
#      flow["mock_llm_responses"]        — for LLM nodes
# ══════════════════════════════════════════════════════════════════

class TriggerHandler:
    """
    trigger.http
    Entry point node — the HTTP request body lands in state["input"].
    Nothing to do here; the engine seeds state with {"input": payload}.
    """

    @staticmethod
    def handle(node: dict, state: dict, _prompts: dict) -> dict:
        inp = state.get("input", {})
        print(f"    trigger received: {json.dumps(inp)[:160]}")
        return {}


class DocHandler:
    """
    doc.pdf_parser, doc.ocr
    Document parsing and OCR nodes.

    Mock data: define a "mock_response" dict in the node config.
    If not present, a minimal generic response is returned.

    Example in flow JSON:
        "config": {
            "mock_response": {
                "extracted_text": "Invoice #1234 ...",
                "total_amount": 1500.00
            }
        }
    """

    @staticmethod
    def handle(node: dict, state: dict, _prompts: dict) -> dict:
        nid  = node["id"]
        cfg  = node.get("config", {})
        imap = cfg.get("input_map", {})
        sub  = node["type"].split(".", 1)[1]   # "pdf_parser" | "ocr"

        if sub == "pdf_parser":
            files = resolve(imap.get("files", "{{state.input.docs}}"), state) or []
            return {nid: {"output": MockTools.pdf_parser(
                files   = files,
                extract = cfg.get("extract", []),
                mock_response = cfg.get("mock_response"),
            )}}

        elif sub == "ocr":
            files = resolve(imap.get("files", "{{state.input.docs}}"), state) or []
            return {nid: {"output": MockTools.ocr(
                files = files,
                mock_response = cfg.get("mock_response"),
            )}}

        print(f"    [WARN] unknown doc subtype '{sub}'")
        return {nid: {"output": None, "skipped": True}}


class DataHandler:
    """
    data.rest_api, data.db_write, data.db_read, data.s3_read

    REST API routing:
      Any "service" name that matches a MockTools method name is called directly.
      Any other service name falls back to MockTools.rest_api (generic echo + mock).
      No hardcoded service registry — fully open to any service name.

    Mock data: define a "mock_response" dict in the node config to control
    what the mock returns for any service, without touching utils.py.

    Example in flow JSON:
        {
          "type": "data.rest_api",
          "config": {
            "service": "my_crm_api",
            "input_map": { "customer_id": "{{state.input.id}}" },
            "mock_response": {
              "customer_name": "Acme Corp",
              "tier": "enterprise"
            }
          }
        }
    """

    @staticmethod
    def handle(node: dict, state: dict, _prompts: dict) -> dict:
        nid  = node["id"]
        cfg  = node.get("config", {})
        imap = cfg.get("input_map", {})
        sub  = node["type"].split(".", 1)[1]   # "rest_api" | "db_write" | ...

        if sub == "rest_api":
            inp           = resolve_inputs(imap, state)
            svc           = cfg.get("service", "generic")
            mock_response = cfg.get("mock_response")

            # If a MockTools method exists with this service name, use it
            # (allows domain-specific mocks to be registered as MockTools methods
            #  without touching DataHandler itself)
            dedicated = getattr(MockTools, svc, None)
            if callable(dedicated):
                result = dedicated(mock_response=mock_response, **inp)
            else:
                result = MockTools.rest_api(
                    service       = svc,
                    inputs        = inp,
                    mock_response = mock_response,
                )
            return {nid: {"output": result}}

        elif sub == "db_write":
            inp   = resolve_inputs(imap, state)
            table = cfg.get("table", inp.pop("table", "default"))
            return {nid: {"output": MockTools.db_write(table=table, **inp)}}

        elif sub == "db_read":
            inp   = resolve_inputs(imap, state)
            table = cfg.get("table", inp.pop("table", "default"))
            mock_response = cfg.get("mock_response")
            return {nid: {"output": MockTools.db_read(
                table=table, mock_response=mock_response, **inp)}}

        elif sub == "s3_read":
            inp           = resolve_inputs(imap, state)
            mock_response = cfg.get("mock_response")
            return {nid: {"output": MockTools.s3_read(
                mock_response=mock_response, **inp)}}

        print(f"    [WARN] unknown data subtype '{sub}'")
        return {nid: {"output": None, "skipped": True}}


class LLMHandler:
    """
    llm.bedrock, llm.openai
    Large language model nodes.

    Resolves input_map templates → fills prompt template → calls model → parses JSON.
    The model is expected to respond with a valid JSON object.
    """

    @staticmethod
    def handle(node: dict, state: dict, prompt_templates: dict) -> dict:
        nid  = node["id"]
        cfg  = node.get("config", {})
        sub  = node["type"].split(".", 1)[1]   # "bedrock" | "openai"

        if sub == "bedrock":
            return LLMHandler._bedrock(nid, cfg, state, prompt_templates)
        elif sub == "openai":
            return LLMHandler._openai(nid, cfg)

        print(f"    [WARN] unknown LLM subtype '{sub}'")
        return {nid: {"output": None, "skipped": True}}

    @staticmethod
    def _bedrock(nid: str, cfg: dict, state: dict,
                 prompt_templates: dict) -> dict:
        imap     = cfg.get("input_map", {})
        resolved = {k: resolve(v, state) for k, v in imap.items()}

        tmpl_key = cfg.get("prompt_template")
        if tmpl_key:
            tmpl   = prompt_templates.get(tmpl_key, "")
            prompt = tmpl.format(**{k: str(v) for k, v in resolved.items()})
        else:
            prompt = cfg.get("prompt", "").format(
                **{k: str(v) for k, v in resolved.items()})

        model_id = cfg.get("model_id", settings.bedrock_model_id)
        print(f"    model    : {model_id}")
        print(f"    prompt   : {prompt[:120].strip()}...")

        raw = call_bedrock(model_id, prompt)
        print(f"    response : {raw[:180].strip()}")
        result = parse_llm_json(raw)
        print(f"    parsed   : {json.dumps(result)[:200]}")
        return {nid: {"output": result}}

    @staticmethod
    def _openai(nid: str, cfg: dict) -> dict:
        # Stub — swap in the openai client when needed
        print(f"    [stub:openai] model={cfg.get('model', 'gpt-4o')}")
        return {nid: {"output": {"text": "openai stub response"}}}


class FlowHandler:
    """
    flow.router, flow.human_in_loop, flow.loop, flow.sub_agent
    Execution control nodes — these are domain-free by definition.
    """

    @staticmethod
    def handle(node: dict, state: dict, _prompts: dict) -> dict:
        nid  = node["id"]
        cfg  = node.get("config", {})
        imap = cfg.get("input_map", {})
        sub  = node["type"].split(".", 1)[1]

        if sub == "router":
            return FlowHandler._router(nid, cfg, imap, state)
        elif sub == "human_in_loop":
            return FlowHandler._human_in_loop(nid, cfg, imap, state)
        elif sub == "loop":
            return FlowHandler._loop(nid, cfg, state)
        elif sub == "sub_agent":
            return FlowHandler._sub_agent(nid, cfg)

        print(f"    [WARN] unknown flow subtype '{sub}'")
        return {nid: {"output": None, "skipped": True}}

    @staticmethod
    def _router(nid: str, cfg: dict, imap: dict, state: dict) -> dict:
        """
        Reads a value from state and maps it to the next node id.
        Writes {node_id: {branch: target_node_id}}.
        LangGraph's conditional edge reads the branch value to route.
        """
        branch_on = cfg.get("branch_on") or (list(imap.values())[0] if imap else "")
        status = (resolve(branch_on, state)
                  if "{{" in str(branch_on)
                  else deep_get(state, branch_on) if branch_on else "")

        branch = next(
            (c["goto"] for c in cfg.get("conditions", [])
             if str(status) == c["if"].split(" == ")[1].strip().strip("'\"")),
            cfg.get("default_goto") or
            (cfg["conditions"][-1]["goto"] if cfg.get("conditions") else "END"),
        )
        print(f"    branch_on='{status}'  →  {branch}")
        return {nid: {"branch": branch}}

    @staticmethod
    def _human_in_loop(nid: str, cfg: dict, imap: dict, state: dict) -> dict:
        """
        Pauses for human review.
        In production: persists state, returns run_id for async resume.
        In mock mode: auto-resolves with mock_decision from the flow JSON config.

        Define mock_decision in the flow JSON:
            "mock_decision": {"approved": true, "reviewer": "ops_team"}
        """
        inp           = resolve_inputs(imap, state)
        entity_label  = (inp.get("id") or inp.get("name") or inp.get("entity_id") or nid)
        mock_decision = cfg.get("mock_decision", {"approved": True})

        print(f"    [human_in_loop] *** PAUSED — {entity_label} ***")
        for k, v in inp.items():
            print(f"      {k}: {v}")
        print(f"      [MOCK] Auto-resolving → {mock_decision}")
        return {nid: {"output": mock_decision}}

    @staticmethod
    def _loop(nid: str, cfg: dict, state: dict) -> dict:
        """
        Tracks iteration count. Wire the graph back-edge in the edge list.
        """
        count    = deep_get(state, f"{nid}.count") or 0
        max_iter = cfg.get("max_iterations", 5)
        done     = count >= max_iter
        print(f"    iteration {count + 1}/{max_iter}  done={done}")
        return {nid: {"count": count + 1, "done": done}}

    @staticmethod
    def _sub_agent(nid: str, cfg: dict) -> dict:
        """
        Calls another agent by its agent_id.
        Stub — replace with InvokeAgentRuntime call in production.
        """
        sub_id = cfg.get("agent_id", "unknown")
        print(f"    [stub:sub_agent] calling agent {sub_id}")
        return {nid: {"output": {"sub_agent_id": sub_id, "result": "stub"}}}


class MCPHandler:
    """
    mcp.<service>
    MCP server integrations — slack, notion, github, and any custom service.

    Routing: if MockTools has a method named after the service, it's called.
    Otherwise falls back to MockTools.mcp_generic.
    No hardcoded service list — fully open to any MCP service name.
    """

    @staticmethod
    def handle(node: dict, state: dict, _prompts: dict) -> dict:
        nid     = node["id"]
        cfg     = node.get("config", {})
        imap    = cfg.get("input_map", {})
        service = node["type"].split(".", 1)[1]   # "slack" | "notion" | ...
        tool    = cfg.get("tool", "")
        inp     = resolve_inputs(imap, state)
        mock_response = cfg.get("mock_response")

        dedicated = getattr(MockTools, service, None)
        if callable(dedicated):
            result = dedicated(tool=tool, mock_response=mock_response, **inp)
        else:
            result = MockTools.mcp_generic(
                service=service, tool=tool,
                mock_response=mock_response, **inp)

        return {nid: {"output": result}}


class MemoryHandler:
    """
    memory.vector_write, memory.vector_read
    Vector store and memory nodes.
    """

    @staticmethod
    def handle(node: dict, state: dict, _prompts: dict) -> dict:
        nid  = node["id"]
        cfg  = node.get("config", {})
        imap = cfg.get("input_map", {})
        sub  = node["type"].split(".", 1)[1]
        inp  = resolve_inputs(imap, state)
        mock_response = cfg.get("mock_response")

        if sub == "vector_write":
            return {nid: {"output": MockTools.vector_write(
                mock_response=mock_response, **inp)}}
        elif sub == "vector_read":
            return {nid: {"output": MockTools.vector_read(
                mock_response=mock_response, **inp)}}

        print(f"    [WARN] unknown memory subtype '{sub}'")
        return {nid: {"output": None, "skipped": True}}


# ══════════════════════════════════════════════════════════════════
# 4.  NODE REGISTRY
#
#  Maps node type prefix → handler class.
#  To add a new category: one entry here.
#  To add a node within a category: one method on the handler class.
#  agent_engine.py never changes.
# ══════════════════════════════════════════════════════════════════

class NodeRegistry:
    """
    Central lookup: node type prefix → handler class.

    Every handler class must implement:
        handle(node: dict, state: dict, prompt_templates: dict) -> dict

    Returns a state delta: {node_id: {...}}
    LangGraph merges it into AgentState after every node.
    """

    REGISTRY: dict[str, Any] = {
        "trigger": TriggerHandler,
        "doc":     DocHandler,
        "data":    DataHandler,
        "llm":     LLMHandler,
        "flow":    FlowHandler,
        "mcp":     MCPHandler,
        "memory":  MemoryHandler,
    }

    @classmethod
    def get_handler(cls, node_type: str):
        prefix = node_type.split(".")[0]
        return cls.REGISTRY.get(prefix)

    @classmethod
    def make_node_fn(cls, node: dict, prompt_templates: dict) -> Callable:
        """
        Build a LangGraph-compatible node function for any node definition.

        To add a new node type:
          - Within an existing category: add a method to the handler class.
          - Brand new category: create a handler class + add to REGISTRY.
          - agent_engine.py never needs to change.
        """
        nid     = node["id"]
        ntype   = node["type"]
        handler = cls.get_handler(ntype)

        def fn(state: dict) -> dict:
            print(f"\n{'─' * 54}")
            print(f"  ▶  {nid}  ({ntype})")
            print(f"{'─' * 54}")

            if handler is None:
                print(f"    [WARN] no handler registered for type '{ntype}'")
                return {nid: {"output": None, "skipped": True}}

            return handler.handle(node, state, prompt_templates)

        fn.__name__ = nid
        return fn

    @classmethod
    def register(cls, prefix: str, handler_class: Any):
        """
        Register a handler at runtime — for plugins or external node types.

        Example:
            from utils import NodeRegistry
            NodeRegistry.register("crm", MyCRMHandler)
        """
        cls.REGISTRY[prefix] = handler_class
        print(f"[NodeRegistry] registered handler for prefix '{prefix}'")


# ══════════════════════════════════════════════════════════════════
# 5.  LLM CLIENT
# ══════════════════════════════════════════════════════════════════

def call_bedrock(model_id: str, prompt: str) -> str:
    """Call AWS Bedrock and return the raw text response."""
    client = get_boto3_client("bedrock-runtime")
    body = {
        "anthropic_version": "bedrock-2023-05-31",
        "max_tokens": 1024,
        "messages": [{"role": "user", "content": prompt}],
    }
    resp = client.invoke_model(
        modelId=model_id,
        body=json.dumps(body),
        contentType="application/json",
        accept="application/json",
    )
    return json.loads(resp["body"].read())["content"][0]["text"]


def parse_llm_json(raw: str) -> dict:
    """
    Parse a JSON object from an LLM response.
    Strips markdown fences if present.
    Falls back to regex extraction of the first {...} block.
    Raises ValueError if no valid JSON is found.
    """
    cleaned = re.sub(r"```(?:json)?", "", raw).strip().rstrip("`").strip()
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        hit = re.search(r"\{.*\}", cleaned, re.DOTALL)
        if hit:
            return json.loads(hit.group())
        raise ValueError(f"LLM response is not valid JSON:\n{raw}")


# ══════════════════════════════════════════════════════════════════
# 6.  MOCK TOOL LIBRARY
#
#  Generic implementations of every external integration.
#  Zero domain-specific knowledge here.
#
#  How mock data works:
#  - Every mock method accepts an optional `mock_response` kwarg.
#  - If provided (from node config in the flow JSON), it's returned directly.
#  - If not provided, a minimal generic stub response is returned.
#  - This means domain-specific test data lives in the flow JSON,
#    not in this file.
#
#  To add a real implementation:
#  - Replace the method body with the actual API call.
#  - The handler that calls it doesn't change.
#  - The flow JSON doesn't change.
# ══════════════════════════════════════════════════════════════════

class MockTools:
    """
    Generic mock implementations of every external integration.
    Domain-specific test data is injected via `mock_response` from the flow JSON.
    """

    # ── Document processing ───────────────────────────────────

    @staticmethod
    def pdf_parser(files: list = None, extract: list = None,
                   mock_response: dict = None, **_) -> dict:
        files = files or []
        print(f"    [mock:pdf_parser] parsing {len(files)} file(s): {files}")
        if mock_response:
            return mock_response
        # Generic stub — field names match what most flows would expect
        return {
            field: f"<mock_{field}>"
            for field in (extract or ["text", "metadata"])
        }

    @staticmethod
    def ocr(files: list = None, mock_response: dict = None, **_) -> dict:
        files = files or []
        print(f"    [mock:ocr] extracting text from {len(files)} file(s)")
        if mock_response:
            return mock_response
        return {"text": "<mock_ocr_text>", "confidence": 0.95}

    # ── Generic REST API ──────────────────────────────────────

    @staticmethod
    def rest_api(service: str = "", inputs: dict = None,
                 mock_response: dict = None, **_) -> dict:
        """
        Generic REST API mock. Called for any service name that doesn't
        have a dedicated MockTools method.
        Returns mock_response if provided, otherwise echoes resolved inputs
        back with a status field — useful for testing that templates resolve.
        """
        inputs = inputs or {}
        print(f"    [mock:rest_api] service={service}  inputs={list(inputs.keys())}")
        if mock_response:
            return mock_response
        # Echo inputs back so template resolution can be verified
        return {"service": service, "status": "ok", "echo": inputs}

    # ── Database / storage ────────────────────────────────────

    @staticmethod
    def db_write(table: str = "default", mock_response: dict = None,
                 **kwargs) -> dict:
        record_id = f"REC_{uuid.uuid4().hex[:8].upper()}"
        print(f"    [mock:db_write] INSERT INTO {table}  record_id={record_id}")
        if mock_response:
            return mock_response
        return {"record_id": record_id, "table": table, "status": "written"}

    @staticmethod
    def db_read(table: str = "default", query: dict = None,
                mock_response: dict = None, **_) -> dict:
        print(f"    [mock:db_read] SELECT FROM {table}  query={query}")
        if mock_response:
            return mock_response
        return {"rows": [], "count": 0, "table": table}

    @staticmethod
    def s3_read(bucket: str = "", key: str = "",
                mock_response: dict = None, **_) -> dict:
        print(f"    [mock:s3_read] s3://{bucket}/{key}")
        if mock_response:
            return mock_response
        return {"content": "<mock_file_content>", "size": 0,
                "bucket": bucket, "key": key}

    # ── MCP integrations ──────────────────────────────────────

    @staticmethod
    def slack(channel: str = "#general", text: str = "",
              tool: str = "", mock_response: dict = None, **_) -> dict:
        print(f"    [mock:slack] → {channel}  |  {str(text)[:80]}")
        if mock_response:
            return mock_response
        return {"ts": str(time.time()), "channel": channel, "ok": True}

    @staticmethod
    def notion(tool: str = "", mock_response: dict = None, **kwargs) -> dict:
        page_id = f"PAGE_{uuid.uuid4().hex[:8]}"
        print(f"    [mock:notion] tool={tool}  page_id={page_id}")
        if mock_response:
            return mock_response
        return {"page_id": page_id, "url": f"https://notion.so/{page_id}"}

    @staticmethod
    def github(tool: str = "", mock_response: dict = None, **kwargs) -> dict:
        print(f"    [mock:github] tool={tool}  kwargs={list(kwargs.keys())}")
        if mock_response:
            return mock_response
        return {"status": "ok", "tool": tool}

    @staticmethod
    def mcp_generic(service: str = "", tool: str = "",
                    mock_response: dict = None, **kwargs) -> dict:
        """Fallback for any mcp.<service> not explicitly defined above."""
        print(f"    [mock:mcp] service={service}  tool={tool}")
        if mock_response:
            return mock_response
        return {"service": service, "tool": tool, "status": "ok"}

    # ── Memory / vector store ─────────────────────────────────

    @staticmethod
    def vector_write(collection: str = "default", documents: list = None,
                     mock_response: dict = None, **_) -> dict:
        docs = documents or []
        print(f"    [mock:vector_write] {len(docs)} docs → {collection}")
        if mock_response:
            return mock_response
        return {"collection": collection, "inserted": len(docs), "status": "ok"}

    @staticmethod
    def vector_read(collection: str = "default", query: str = "",
                    top_k: int = 5, mock_response: dict = None, **_) -> dict:
        print(f"    [mock:vector_read] query='{str(query)[:40]}'  top_k={top_k}")
        if mock_response:
            return mock_response
        return {"results": [], "collection": collection, "count": 0}


# ══════════════════════════════════════════════════════════════════
# 7.  MOCK LLM PATCHER
# ══════════════════════════════════════════════════════════════════

def patch_mock_llm(agent_def: dict, scenario_name: str) -> None:
    """
    Replace call_bedrock with a function that returns canned responses.

    Reads mock_llm_responses[scenario_name] from the agent definition JSON.
    If the scenario has multiple LLM nodes that fire sequentially,
    provide one response string per call in order in the array.

    Falls back to a neutral default if no mock responses are defined.
    """
    mock_responses = (
        agent_def.get("mock_llm_responses", {}).get(scenario_name)
        or agent_def.get("mock_llm_responses", {}).get("default")
        or [json.dumps({"result": "mock", "status": "ok"})]
    )
    counter = [0]

    def _mock(model_id: str, prompt: str) -> str:
        idx = min(counter[0], len(mock_responses) - 1)
        counter[0] += 1
        print(f"    [llm:MOCK] canned response #{idx + 1}/{len(mock_responses)}")
        return mock_responses[idx]

    import utils as _self
    _self.call_bedrock = _mock


# ══════════════════════════════════════════════════════════════════
# 8.  PRETTY PRINTER
# ══════════════════════════════════════════════════════════════════

def print_summary(agent_def: dict, state: dict, elapsed: float) -> None:
    """Print a clean summary of all node outputs after execution completes."""
    print("\n" + "═" * 62)
    print(f"  EXECUTION COMPLETE  —  "
          f"{agent_def.get('name', agent_def.get('agent_id', '?'))}")
    print("═" * 62)

    node_order = [n["id"] for n in agent_def.get("nodes", [])]
    for nid in node_order:
        val = state.get(nid)
        if val is None:
            continue
        if isinstance(val, dict) and "branch" in val:
            print(f"  {nid:<28} → branch: {val['branch']}")
        elif isinstance(val, dict) and "output" in val:
            out = val["output"]
            if isinstance(out, dict):
                display = {
                    k: (str(v)[:60] + "…"
                        if isinstance(v, str) and len(str(v)) > 60 else v)
                    for k, v in out.items()
                }
                print(f"  {nid:<28} → {display}")
            else:
                print(f"  {nid:<28} → {str(out)[:80]}")
        elif val:
            print(f"  {nid:<28} → {str(val)[:80]}")

    print(f"\n  Total time : {elapsed:.3f}s")
    print("═" * 62 + "\n")