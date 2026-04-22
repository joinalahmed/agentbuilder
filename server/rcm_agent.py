"""
RCM Agent Flow Engine
=====================
Loads rcm_flow.json and executes it as a LangGraph StateGraph.
Uses AWS Bedrock (Claude) for LLM nodes.
All non-LLM nodes are mock tools for local testing.

Usage:
    python rcm_agent.py                     # needs_fix scenario (default)
    python rcm_agent.py --scenario clean    # clean claim path
    python rcm_agent.py --scenario denial   # denial + appeal path
    python rcm_agent.py --mock              # mock ALL nodes (no AWS needed)
"""

import json
import re
import sys
import uuid
import time
import argparse
from typing import Any, TypedDict, Optional

import boto3
from langgraph.graph import StateGraph, END
from dotenv import load_dotenv

# Load environment variables from .env file
load_dotenv()


# ─────────────────────────────────────────────────────────────
# 1.  LOAD AGENT DEFINITION
# ─────────────────────────────────────────────────────────────

with open("rcm_flow.json") as f:
    AGENT_DEF = json.load(f)

PROMPT_TEMPLATES = AGENT_DEF["prompt_templates"]
NODES_BY_ID      = {n["id"]: n for n in AGENT_DEF["nodes"]}


# ─────────────────────────────────────────────────────────────
# 2.  LANGGRAPH STATE
# ─────────────────────────────────────────────────────────────
# TypedDict with total=False: every key is optional.
# LangGraph merges each node's returned dict into this state,
# so ALL prior node outputs accumulate and stay accessible.

class RCMState(TypedDict, total=False):
    input:            dict
    n2_docs:          Optional[dict]
    n3_ehr:           Optional[dict]
    n4_eligibility:   Optional[dict]
    n5_coding:        Optional[dict]
    n6_router:        Optional[dict]
    n7a_submit:       Optional[dict]
    n7b_human_review: Optional[dict]
    n7c_appeal:       Optional[dict]
    n9_audit:         Optional[dict]
    n10_notify:       Optional[dict]


# ─────────────────────────────────────────────────────────────
# 3.  HELPERS
# ─────────────────────────────────────────────────────────────

def _deep_get(obj: Any, path: str) -> Any:
    """dot-path traversal: 'n2_docs.output.cpt_codes' → value or None"""
    cur = obj
    for part in path.split("."):
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        else:
            return None
    return cur


# ─────────────────────────────────────────────────────────────
# 4.  MOCK TOOL IMPLEMENTATIONS
# ─────────────────────────────────────────────────────────────

def mock_pdf_parser(files: list) -> dict:
    print(f"    [doc.pdf_parser] Parsing {len(files)} file(s): {files}")
    return {
        "cpt_codes":          ["99213", "93000"],
        "icd10_codes":        ["I10", "Z00.00"],
        "service_date":       "2025-03-12",
        "rendering_provider": "NPI_1234567",
        "billed_amount":      485.00,
    }


def mock_ehr(patient_id: str) -> dict:
    print(f"    [data.rest_api/ehr] GET /patients/{patient_id}")
    return {
        "member_id":    "BCBS_M_77201",
        "diagnoses":    ["I10", "Z00.00"],
        "auth_codes":   ["99213"],        # 93000 intentionally NOT authorized
        "provider_npi": "NPI_1234567",
    }


def mock_eligibility(member_id: str, payer_id: str, service_date: str) -> dict:
    print(f"    [eligibility] member={member_id}  payer={payer_id}  date={service_date}")
    return {
        "active":         True,
        "plan":           "PPO Gold",
        "deductible_met": True,
        "copay":          30.00,
        "prior_auth_req": False,
        "cpt_covered":    ["99213", "93000"],
    }


def mock_payer_submit(claim_id: str, cpt_codes: list, billed: float) -> dict:
    sub_id = f"SUB_{uuid.uuid4().hex[:8].upper()}"
    print(f"    [payer_submit] EDI 837  claim={claim_id}  sub_id={sub_id}")
    return {
        "submission_id": sub_id,
        "status":        "accepted",
        "expected_pay":  round((billed or 0.0) * 0.80, 2),
    }


def mock_human_review(claim_id: str, issues: list,
                      recommendation: str, mock_decision: dict) -> dict:
    print(f"    [human_in_loop] *** PAUSED — claim {claim_id} sent to coding queue ***")
    print(f"      Issues         : {issues}")
    print(f"      Recommendation : {recommendation}")
    print(f"      [MOCK] Auto-resolving → {mock_decision}")
    return mock_decision


def mock_db_write(table: str, claim_id: str, branch: str, issues: list) -> dict:
    log_id = f"LOG_{uuid.uuid4().hex[:8].upper()}"
    print(f"    [db_write] INSERT {table}  log_id={log_id}  branch={branch}")
    return {"log_id": log_id, "table": table, "claim_id": claim_id}


def mock_slack(channel: str, claim_id: str, branch: str, recommendation: str) -> dict:
    print(f"    [slack] → {channel}  |  claim={claim_id}  path={branch}")
    print(f"      {recommendation}")
    return {"ts": str(time.time()), "channel": channel}


# ─────────────────────────────────────────────────────────────
# 5.  BEDROCK LLM ADAPTER  (replaced by --mock flag if needed)
# ─────────────────────────────────────────────────────────────

def call_bedrock(model_id: str, prompt: str) -> str:
    client = boto3.client("bedrock-runtime", region_name="us-east-1")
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


def run_llm_node(node: dict, state: RCMState) -> dict:
    """Resolves inputs → fills prompt → calls Bedrock → parses JSON output."""
    cfg = node["config"]

    resolved = {}
    for key, tmpl in cfg.get("input_map", {}).items():
        m = re.match(r"\{\{state\.(.+)\}\}", str(tmpl))
        resolved[key] = _deep_get(state, m.group(1)) if m else tmpl

    template_str = PROMPT_TEMPLATES[cfg["prompt_template"]]
    prompt = template_str.format(**{k: str(v) for k, v in resolved.items()})
    print(f"    [llm.bedrock] model={cfg['model_id']}")
    print(f"    [llm.bedrock] prompt snippet: {prompt[:120].strip()}...")

    raw = call_bedrock(cfg["model_id"], prompt)
    print(f"    [llm.bedrock] raw response: {raw[:200].strip()}")

    cleaned = re.sub(r"```(?:json)?", "", raw).strip().rstrip("`").strip()
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        hit = re.search(r"\{.*\}", cleaned, re.DOTALL)
        if hit:
            return json.loads(hit.group())
        raise ValueError(f"LLM did not return valid JSON:\n{raw}")


# ─────────────────────────────────────────────────────────────
# 6.  ADAPTER BUS
# ─────────────────────────────────────────────────────────────

def make_node_fn(node: dict):
    """
    Returns a LangGraph node function for a given node definition.
    Receives full RCMState, returns a delta dict keyed by node id.
    LangGraph merges the delta into the accumulated state automatically.
    """
    nid   = node["id"]
    ntype = node["type"]
    cfg   = node["config"]

    def fn(state: RCMState) -> dict:
        print(f"\n{'─'*52}")
        print(f"  ▶  {nid}  ({ntype})")
        print(f"{'─'*52}")

        if ntype == "trigger.http":
            print(f"    Claim {state.get('input',{}).get('claim_id','?')} received")
            return {}

        elif ntype == "doc.pdf_parser":
            files = state.get("input", {}).get("docs", [])
            return {nid: {"output": mock_pdf_parser(files)}}

        elif ntype == "data.rest_api":
            svc = cfg.get("service")
            if svc == "ehr":
                result = mock_ehr(_deep_get(state, "input.patient_id"))
            elif svc == "eligibility":
                result = mock_eligibility(
                    _deep_get(state, "n3_ehr.output.member_id"),
                    _deep_get(state, "input.payer_id"),
                    _deep_get(state, "n2_docs.output.service_date"),
                )
            elif svc == "payer_submit":
                result = mock_payer_submit(
                    _deep_get(state, "input.claim_id"),
                    _deep_get(state, "n2_docs.output.cpt_codes") or [],
                    _deep_get(state, "n2_docs.output.billed_amount") or 0.0,
                )
            else:
                result = {"mock": True, "service": svc}
            return {nid: {"output": result}}

        elif ntype == "llm.bedrock":
            result = run_llm_node(node, state)
            print(f"    parsed → {json.dumps(result)}")
            return {nid: {"output": result}}

        elif ntype == "flow.router":
            status = _deep_get(state, "n5_coding.output.status") or ""
            branch = next(
                (c["goto"] for c in cfg["conditions"]
                 if status == c["if"].split(" == ")[1].strip().strip("'\"")),
                cfg["conditions"][-1]["goto"],
            )
            print(f"    coding_status='{status}'  →  {branch}")
            return {nid: {"branch": branch}}

        elif ntype == "flow.human_in_loop":
            coding = _deep_get(state, "n5_coding.output") or {}
            result = mock_human_review(
                claim_id      = _deep_get(state, "input.claim_id"),
                issues        = coding.get("issues", []),
                recommendation= coding.get("recommendation", ""),
                mock_decision = cfg.get("mock_decision", {}),
            )
            return {nid: {"output": result}}

        elif ntype == "data.db_write":
            result = mock_db_write(
                table    = cfg["table"],
                claim_id = _deep_get(state, "input.claim_id"),
                branch   = _deep_get(state, "n6_router.branch") or "unknown",
                issues   = _deep_get(state, "n5_coding.output.issues") or [],
            )
            return {nid: {"output": result}}

        elif ntype == "mcp.slack":
            result = mock_slack(
                channel       = cfg.get("input_map", {}).get("channel", "#billing-ops"),
                claim_id      = _deep_get(state, "input.claim_id") or "",
                branch        = _deep_get(state, "n6_router.branch") or "",
                recommendation= _deep_get(state, "n5_coding.output.recommendation") or "",
            )
            return {nid: {"output": result}}

        else:
            print(f"    [WARN] Unknown node type: {ntype}")
            return {}

    fn.__name__ = nid
    return fn


# ─────────────────────────────────────────────────────────────
# 7.  BUILD LANGGRAPH FROM JSON
# ─────────────────────────────────────────────────────────────

def build_graph(agent_def: dict):
    """
    Reads agent definition JSON → compiles LangGraph StateGraph[RCMState].

    Key rules:
    - Each node fn returns {node_id: {output: ...}} — LangGraph merges into state.
    - Router node returns {node_id: {branch: target_node_id}}.
    - Conditional edges read state[router_id]['branch'] to pick the next node.
    - All three branch paths (submit / human_review / appeal) converge at n9_audit.
    """
    nodes = agent_def["nodes"]
    edges = agent_def["edges"]

    router_ids   = {n["id"] for n in nodes if n["type"] == "flow.router"}
    cond_edges   = {}   # router_id → {target_id: target_id}
    branch_targets = set()

    for edge in edges:
        if edge["from"] in router_ids:
            cond_edges.setdefault(edge["from"], {})
            cond_edges[edge["from"]][edge["to"]] = edge["to"]
            branch_targets.add(edge["to"])

    graph = StateGraph(RCMState)

    for node in nodes:
        graph.add_node(node["id"], make_node_fn(node))

    graph.set_entry_point(nodes[0]["id"])

    # Linear edges (skip router outgoing — handled as conditional below)
    added = set()
    for edge in edges:
        frm = edge["from"]
        if frm in router_ids or frm in added:
            continue
        graph.add_edge(frm, edge["to"])
        added.add(frm)

    # Conditional edges — each router writes its chosen branch into state
    for router_id, target_map in cond_edges.items():
        def make_route(rid):
            def route(state: RCMState) -> str:
                router_out = state.get(rid)
                return router_out.get("branch", "") if isinstance(router_out, dict) else ""
            return route
        graph.add_conditional_edges(router_id, make_route(router_id), target_map)

    # Convergence: all branches → audit → notify → END
    for bid in branch_targets:
        graph.add_edge(bid, "n9_audit")
    graph.add_edge("n9_audit",   "n10_notify")
    graph.add_edge("n10_notify", END)

    return graph.compile()


# ─────────────────────────────────────────────────────────────
# 8.  TEST SCENARIOS & MOCK LLM RESPONSES
# ─────────────────────────────────────────────────────────────

SCENARIOS = {
    "needs_fix": {
        "claim_id": "CLM_8821", "patient_id": "PT_4492", "payer_id": "BCBS_TX",
        "docs": ["s3://claims/CLM_8821_eob.pdf", "s3://claims/CLM_8821_superbill.pdf"],
    },
    "clean": {
        "claim_id": "CLM_9001", "patient_id": "PT_1100", "payer_id": "UHC_CA",
        "docs": ["s3://claims/CLM_9001_superbill.pdf"],
    },
    "denial": {
        "claim_id": "CLM_7733", "patient_id": "PT_8844", "payer_id": "AETNA_NY",
        "docs": ["s3://claims/CLM_7733_eob.pdf"],
    },
}

MOCK_LLM = {
    "needs_fix": [
        json.dumps({"status": "needs_fix", "confidence": 0.91,
                    "issues": ["CPT 93000 not in auth_codes", "Unbundling concern: 99213+93000"],
                    "recommendation": "Remove 93000 or obtain retro-auth. Submit 99213 separately."}),
    ],
    "clean": [
        json.dumps({"status": "clean", "confidence": 0.98, "issues": [],
                    "recommendation": "All CPT codes match diagnoses and auth list. Submit immediately."}),
    ],
    "denial": [
        json.dumps({"status": "denial", "confidence": 0.87,
                    "issues": ["Procedure not covered under plan", "Missing prior auth"],
                    "recommendation": "File appeal with medical necessity documentation."}),
        json.dumps({"appeal_letter":
                    "Dear AETNA Claims Review,\n\n"
                    "We formally appeal denial of claim CLM_7733 for patient PT_8844. "
                    "The procedure was medically necessary per attached clinical notes. "
                    "We request reconsideration based on the enclosed physician letter.\n\n"
                    "Sincerely,\nBilling Department",
                    "priority": "urgent"}),
    ],
}


# ─────────────────────────────────────────────────────────────
# 9.  SUMMARY PRINTER
# ─────────────────────────────────────────────────────────────

def print_summary(inp: dict, state: RCMState, elapsed: float):
    coding = _deep_get(state, "n5_coding.output") or {}
    branch = _deep_get(state, "n6_router.branch") or "unknown"
    audit  = _deep_get(state, "n9_audit.output") or {}

    print("\n" + "═" * 60)
    print("  FINAL SUMMARY")
    print("═" * 60)
    print(f"  Claim ID       : {inp['claim_id']}")
    print(f"  Patient        : {inp['patient_id']}")
    print(f"  Payer          : {inp['payer_id']}")
    print(f"  CPT codes      : {_deep_get(state, 'n2_docs.output.cpt_codes')}")
    print(f"  ICD-10 codes   : {_deep_get(state, 'n2_docs.output.icd10_codes')}")
    print(f"  Billed         : ${_deep_get(state, 'n2_docs.output.billed_amount') or 0:.2f}")
    print(f"  Auth codes     : {_deep_get(state, 'n3_ehr.output.auth_codes')}")
    print(f"  Coverage       : {_deep_get(state, 'n4_eligibility.output.plan')}  "
          f"deductible_met={_deep_get(state, 'n4_eligibility.output.deductible_met')}")
    print()
    print(f"  Coding status  : {coding.get('status','?')}")
    print(f"  Confidence     : {coding.get('confidence','?')}")
    print(f"  Issues         : {coding.get('issues', [])}")
    print(f"  Recommendation : {coding.get('recommendation','?')}")
    print()
    print(f"  ▶ Branch taken : {branch}")
    print()

    if branch == "n7a_submit":
        sub = _deep_get(state, "n7a_submit.output") or {}
        print(f"  Submission ID  : {sub.get('submission_id')}")
        print(f"  Expected pay   : ${sub.get('expected_pay', 0):.2f}")
    elif branch == "n7b_human_review":
        hr = _deep_get(state, "n7b_human_review.output") or {}
        print(f"  Coder decision : {hr.get('action')}")
        print(f"  Resubmit flag  : {hr.get('resubmit')}")
        print(f"  Coder ID       : {hr.get('coder_id')}")
    elif branch == "n7c_appeal":
        ap = _deep_get(state, "n7c_appeal.output") or {}
        print(f"  Appeal priority: {ap.get('priority')}")
        letter = ap.get("appeal_letter", "")
        print(f"  Appeal letter  :\n    " + letter[:350].replace("\n", "\n    "))

    print()
    print(f"  Audit log ID   : {audit.get('log_id')}")
    print(f"  Total time     : {elapsed:.2f}s")
    print("═" * 60 + "\n")


# ─────────────────────────────────────────────────────────────
# 10.  MAIN
# ─────────────────────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser(description="RCM Agent Flow Engine")
    parser.add_argument("--scenario", choices=list(SCENARIOS), default="needs_fix")
    parser.add_argument("--mock", action="store_true",
                        help="Mock LLM calls — no AWS credentials required")
    args = parser.parse_args()

    # Patch Bedrock in mock mode
    if args.mock:
        responses  = MOCK_LLM[args.scenario]
        counter    = [0]
        def _mock_bedrock(model_id: str, prompt: str) -> str:
            idx = min(counter[0], len(responses) - 1)
            counter[0] += 1
            print(f"    [llm.bedrock:MOCK] canned response #{idx + 1}")
            return responses[idx]
        # Patch the module-level name so run_llm_node picks it up
        globals()["call_bedrock"] = _mock_bedrock

    scenario_input = SCENARIOS[args.scenario]

    print("\n" + "═" * 60)
    print(f"  RCM AGENT  —  {AGENT_DEF['name']}")
    print(f"  agent_id : {AGENT_DEF['agent_id']}")
    print(f"  scenario : {args.scenario}")
    print(f"  mode     : {'MOCK (no AWS)' if args.mock else 'LIVE (AWS Bedrock)'}")
    print("═" * 60)

    print("\n[Engine] Compiling LangGraph from rcm_flow.json ...")
    runnable = build_graph(AGENT_DEF)
    print("[Engine] Graph compiled. Starting execution ...\n")

    t0          = time.time()
    final_state = runnable.invoke({"input": scenario_input})
    elapsed     = time.time() - t0

    print_summary(scenario_input, final_state, elapsed)
    return final_state


if __name__ == "__main__":
    main()