"""
invoke_agentcore.py
===================
Invokes the deployed AgentCore Runtime with a claim payload.
Each invocation gets its own isolated microVM session.

Usage:
    # Use saved ARN from deploy script:
    python invoke_agentcore.py --scenario needs_fix --mock

    # Explicit endpoint ARN:
    python invoke_agentcore.py \\
        --endpoint-arn arn:aws:bedrock-agentcore:us-east-1:123:agent-runtime/abc/endpoint/def \\
        --scenario clean

    # Raw input JSON:
    python invoke_agentcore.py \\
        --input '{"claim_id":"CLM_001","patient_id":"PT_99","payer_id":"BCBS","docs":[]}' \\
        --mock

    # Stream response (for long-running flows):
    python invoke_agentcore.py --scenario denial --stream
"""

import argparse
import boto3
import json
import sys
sys.path.insert(0, "..")
from config import settings, get_boto3_client
import os
import sys
import time
import uuid


# ── Load saved deployment info ────────────────────────────────────────────────

def load_deploy_info() -> dict:
    if os.path.exists(".agentcore_deploy.json"):
        with open(".agentcore_deploy.json") as f:
            return json.load(f)
    return {}


# ── Invoke ────────────────────────────────────────────────────────────────────

def invoke(endpoint_arn: str, payload: dict, region: str,
           session_id: str = None, stream: bool = False) -> dict:
    """
    Calls InvokeAgentRuntime with the given payload.
    session_id ties multiple calls into one microVM session (up to 8hrs).
    A new session_id = a fresh microVM.
    """
    client = get_boto3_client("bedrock-agentcore", region)
    session_id = session_id or f"sess-{uuid.uuid4().hex[:12]}"

    print(f"[invoke] endpoint : {endpoint_arn}")
    print(f"[invoke] session  : {session_id}")
    print(f"[invoke] payload  : {json.dumps(payload)[:120]}")
    print()

    t0 = time.time()

    response = client.invoke_agent_runtime(
        agentRuntimeArn  = endpoint_arn,   # accepts runtime ARN or runtime ID
        runtimeSessionId = session_id,
        payload          = json.dumps(payload).encode("utf-8"),
        contentType      = "application/json",
        accept           = "application/json",
    )
    elapsed = time.time() - t0
    # Response body is always a streaming body — read it fully
    raw = response["response"].read().decode("utf-8")

    if stream:
        print("[invoke] Response:")
        print(raw)

    print(f"[invoke] Received response in {elapsed:.3f}s")
    print()

    try:
        result = json.loads(raw)
    except json.JSONDecodeError:
        result = {"raw": raw}

    return result, session_id


def print_result(result: dict):
    print("═" * 60)
    print("  AGENTCORE RUNTIME RESPONSE")
    print("═" * 60)

    status = result.get("status", "?")
    print(f"  Status     : {status}")

    if status == "error":
        print(f"  Error      : {result.get('error')}")
        tb = result.get("traceback", "")
        if tb:
            print(f"\n  Traceback:\n{tb}")
        return

    print(f"  Session    : {result.get('session_id')}")
    print(f"  Flow       : {result.get('flow')}")
    print(f"  Branch     : {result.get('branch')}")

    state = result.get("state", {})
    if state:
        print("\n  Node outputs:")
        for k, v in state.items():
            if k == "input":
                continue
            if isinstance(v, dict) and "branch" in v:
                print(f"    {k:<28} → branch: {v['branch']}")
            elif isinstance(v, dict) and "output" in v:
                out = v["output"]
                if isinstance(out, dict):
                    display = {
                        key: (str(val)[:60] + "…" if isinstance(val, str) and len(str(val)) > 60 else val)
                        for key, val in out.items()
                    }
                    print(f"    {k:<28} → {display}")
                else:
                    print(f"    {k:<28} → {str(out)[:80]}")

    print("═" * 60 + "\n")


# ── Local test mode ───────────────────────────────────────────────────────────
# When you don't have a deployed runtime yet, run the entrypoint directly
# by starting main.py locally (agentcore dev) and hitting localhost:8080.

def invoke_local(payload: dict) -> dict:
    import urllib.request
    import urllib.error
    url  = "http://localhost:8080/invocations"
    data = json.dumps(payload).encode("utf-8")
    req  = urllib.request.Request(url, data=data,
                                  headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.URLError as e:
        print(f"[invoke_local] Could not connect to localhost:8080 — is 'python main.py' running?")
        print(f"  Error: {e}")
        sys.exit(1)


# ── Main ───────────────────────────────────────────────────────────────────────

def main():
    deploy_info = load_deploy_info()

    parser = argparse.ArgumentParser(description="Invoke AgentCore Runtime")
    parser.add_argument("--endpoint-arn", default=deploy_info.get("runtime_arn"),
                        help="AgentCore runtime ARN (auto-loaded from .agentcore_deploy.json)")
    parser.add_argument("--region", default=deploy_info.get("region", "us-east-1"))
    parser.add_argument("--scenario", default="needs_fix",
                        choices=["needs_fix", "clean", "denial"],
                        help="Which test scenario to run")
    parser.add_argument("--input", default=None,
                        help="Raw JSON input (overrides --scenario)")
    parser.add_argument("--flow", default="rcm_flow.json",
                        help="Flow JSON file name (must be bundled in the deployment zip)")
    parser.add_argument("--mock", action="store_true",
                        help="Mock LLM calls inside the microVM")
    parser.add_argument("--session-id", default=None,
                        help="Reuse an existing session (same microVM, maintains context)")
    parser.add_argument("--stream", action="store_true",
                        help="Stream the response")
    parser.add_argument("--local", action="store_true",
                        help="Hit localhost:8080 instead of AgentCore Runtime (for local dev)")
    args = parser.parse_args()

    # Build payload
    payload = {
        "flow":     args.flow,
        "scenario": args.scenario,
        "mock":     args.mock,
    }
    if args.input:
        payload["input"] = json.loads(args.input)

    print("\n" + "═" * 60)
    print("  AgentCore Runtime Invocation")
    print(f"  scenario : {args.scenario}")
    print(f"  mock     : {args.mock}")
    print(f"  local    : {args.local}")
    print("═" * 60 + "\n")

    if args.local:
        print("[invoke] Using local server at localhost:8080")
        result = invoke_local(payload)
        print_result(result)
        return

    if not args.endpoint_arn:
        print("[invoke] ERROR: --endpoint-arn required (or run deploy_agentcore.py first)")
        sys.exit(1)

    result, session_id = invoke(
        endpoint_arn = args.endpoint_arn,
        payload      = payload,
        region       = args.region,
        session_id   = args.session_id,
        stream       = args.stream,
    )
    print_result(result)

    print(f"  Session ID saved: {session_id}")
    print(f"  To continue this session (same microVM):")
    print(f"    python invoke_agentcore.py --session-id {session_id} --scenario clean\n")


if __name__ == "__main__":
    main()